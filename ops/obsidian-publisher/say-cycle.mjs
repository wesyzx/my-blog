import fs from 'node:fs/promises'
import path from 'node:path'
import { SAY_MEDIA_PATH, SAY_SNAPSHOT_PATH, parseSaySnapshot, sayMediaIds } from '../../lib/say-contract.mjs'

const STABILITY_MS = 90_000

export async function advanceSay(snapshot, staging, {
  url, token, stateDir, now = Date.now(), transport = fetch,
}) {
  const endpoint = new URL(url)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || !token || !stateDir) {
    throw new Error('Say publisher configuration is incomplete')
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
  const current = await request(SAY_SNAPSHOT_PATH)
  let active = null
  if (current.ok) {
    active = parseSaySnapshot(await current.json())
    if (!active) throw new Error('Cloudflare returned an invalid say snapshot')
  } else if (current.status !== 404) {
    throw new Error('Cloudflare say snapshot is unavailable')
  }
  if (active?.revision === snapshot.revision) return 'idle'

  const existing = active ? sayMediaIds(active) : new Set()
  const authorization = `Bearer ${token}`
  for (const image of sayMediaIds(snapshot)) {
    if (existing.has(image)) continue
    const response = await request(`${SAY_MEDIA_PATH}${image}`, {
      method: 'PUT',
      headers: { Authorization: authorization, 'Content-Type': 'application/octet-stream' },
      body: await fs.readFile(path.join(staging, image)),
    })
    if (!response.ok) throw new Error('Cloudflare rejected a say image')
    await response.body?.cancel()
  }
  const response = await request(SAY_SNAPSHOT_PATH, {
    method: 'PUT',
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
      ...(active ? { 'If-Match': `"${active.revision}"` } : { 'If-None-Match': '*' }),
    },
    body: JSON.stringify(snapshot),
  })
  if (!response.ok || (await response.json())?.revision !== snapshot.revision) {
    throw new Error('Cloudflare did not confirm say publication')
  }
  return 'published'
}
