import { syncMainland } from './mainland-cycle.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
const STABILITY_MS = 90_000

export async function advanceSnapshot(snapshot, staging, {
  url, token, stateDir, now = Date.now(), transport = fetch, allowInitialEmpty = true,
  onPublished, waitUntil, mainland,
}, { snapshotPath, mediaPath, parseSnapshot, mediaIds }) {
  const endpoint = new URL(url)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || !token || !stateDir) {
    throw new Error('Snapshot publisher configuration is incomplete')
  }
  const candidateFile = path.join(stateDir, 'candidate.json')
  const candidate = await fs.readFile(candidateFile, 'utf8')
    .then((source) => JSON.parse(source)).catch(() => null)
  if (candidate?.revision !== snapshot.revision || !Number.isFinite(candidate.since) || candidate.since > now) {
    await fs.mkdir(stateDir, { recursive: true, mode: 0o700 })
    await fs.writeFile(`${candidateFile}.tmp`, JSON.stringify({ revision: snapshot.revision, since: now }), { mode: 0o600 })
    await fs.rename(`${candidateFile}.tmp`, candidateFile)
    return 'waiting_for_stability'
  }
  if (now - candidate.since < STABILITY_MS) return 'waiting_for_stability'

  const request = (resource, init) => transport(new URL(resource, endpoint.origin), {
    ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25_000),
  })
  const current = await request(snapshotPath)
  let active = null
  if (current.ok) {
    active = parseSnapshot(await current.json())
    if (!active) throw new Error('Cloudflare returned an invalid snapshot')
  } else if (current.status !== 404) {
    throw new Error('Cloudflare snapshot is unavailable')
  }
  if (active?.revision === snapshot.revision) {
    if (mainland) await syncMainland(active, stateDir, now, mainland)
    return 'idle'
  }
  if (!active && !snapshot.entries.length && !allowInitialEmpty) {
    throw new Error('Refusing to initialize an empty publication without approval')
  }

  const existing = active ? mediaIds(active) : new Set()
  const authorization = `Bearer ${token}`
  for (const image of mediaIds(snapshot)) {
    if (existing.has(image)) continue
    const response = await request(`${mediaPath}${image}`, {
      method: 'PUT',
      headers: { Authorization: authorization, 'Content-Type': 'application/octet-stream' },
      body: await fs.readFile(path.join(staging, image)),
    })
    if (!response.ok) throw new Error('Cloudflare rejected a media object')
    await response.body?.cancel()
  }
  const response = await request(snapshotPath, {
    method: 'PUT',
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
      ...(active ? { 'If-Match': `"${active.revision}"` } : { 'If-None-Match': '*' }),
    },
    body: JSON.stringify(snapshot),
  })
  if (!response.ok || (await response.json())?.revision !== snapshot.revision) {
    throw new Error('Cloudflare did not confirm publication')
  }
  if (onPublished) {
    const notification = Promise.resolve().then(() => onPublished(snapshot)).catch((error) => {
      console.error(`International revalidation hook failed: ${error instanceof Error ? error.message : 'request error'}`)
    })
    if (typeof waitUntil === 'function') waitUntil(notification)
    else await notification
  }
  if (mainland) await syncMainland(snapshot, stateDir, now, mainland)
  return 'published'
}
