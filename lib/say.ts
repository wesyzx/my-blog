import 'server-only'
import { fetchUpstream } from '@/lib/fetch-upstream'
import { cache } from 'react'
import { SAY_SNAPSHOT_PATH, parseSaySnapshot } from './say-contract.mjs'
import { getEdgeKV, readEdgeKVJson, writeEdgeKVJson } from './edgeone-kv'

const SAY_KV_KEY = 'say/snapshot'
const SAY_KV_MAX_AGE_MS = 5 * 60 * 1000

export { formatSayDate, SAY_COMMENTS_ANCHOR, sayExcerpt, sayHref, sayImageUrl, sayLabel } from './say-display'

export function getSayOrigin() {
  const configured = process.env.SAY_API_URL ?? (process.env.NODE_ENV === 'production' ? 'https://say.215320.xyz' : undefined)
  if (!configured) return null
  try {
    const endpoint = new URL(configured)
    const loopback = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
    if ((!loopback && endpoint.protocol !== 'https:') || endpoint.username || endpoint.password) return null
    return endpoint.origin
  } catch {
    return null
  }
}

export const getSayData = cache(async () => {
  const kv = getEdgeKV('SAY_KV')
  if (kv) {
    const cached = await readEdgeKVJson<unknown>(kv, SAY_KV_KEY, SAY_KV_MAX_AGE_MS)
    const parsed = cached ? parseSaySnapshot(cached) : null
    if (parsed) return { entries: parsed.entries }
  }

  const origin = getSayOrigin()
  if (!origin) return null
  try {
    const response = await fetchUpstream(new URL(SAY_SNAPSHOT_PATH, origin), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3_000),
    }, 'say')
    if (!response.ok) return null
    const snapshot = parseSaySnapshot(await response.json())
    if (!snapshot) return null
    if (kv) void writeEdgeKVJson(kv, SAY_KV_KEY, snapshot)
    return { entries: snapshot.entries }
  } catch {
    return null
  }
})
