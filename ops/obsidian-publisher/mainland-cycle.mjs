import fs from 'node:fs/promises'
import path from 'node:path'
import { publishMainland } from './mainland-publication.mjs'

// Each resource has a single systemd oneshot writer. A newer complete snapshot
// supersedes any pending delivery, including when all entries were withdrawn.
export async function syncMainland(snapshot, stateDir, now, options) {
  const { resource, env = process.env } = options
  if (!env.MAINLAND_PUBLICATION_SECRET?.trim()) return
  const file = path.join(stateDir, `mainland-${resource}.json`)
  async function save(state) {
    await fs.writeFile(file + '.tmp', JSON.stringify(state), { mode: 0o600 })
    await fs.rename(file + '.tmp', file)
  }
  const source = await fs.readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  let job = source === null ? null : JSON.parse(source)
  if (source !== null && (!Number.isSafeInteger(job?.version) || job.version <= 0 ||
      typeof job.revision !== 'string' || typeof job.pending !== 'boolean')) {
    throw new Error('Invalid mainland publication state')
  }
  const { revision } = snapshot
  if (job?.revision !== revision) {
    const version = Math.max(now, (job?.version ?? 0) + 1)
    if (!Number.isSafeInteger(version)) throw new Error('Invalid mainland publication version')
    job = { revision, version, pending: true, snapshot }
    await save(job)
  }
  if (!job.pending) return
  const result = await publishMainland(resource, job.snapshot, job.version, options)
  if (result.ok || result.reason === 'stale_version') {
    // Never assign a fresh timestamp to a rejected old delivery.
    await save({ revision, version: job.version, pending: false })
  }
  if (!result.ok) console.error(`Mainland publication ${resource}: ${result.reason}`)
}
