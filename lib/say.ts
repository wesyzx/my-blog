import 'server-only'
import { fetchUpstream } from '@/lib/fetch-upstream'
import { cache } from 'react'
import { SAY_SNAPSHOT_PATH, parseSaySnapshot } from './say-contract.mjs'
import { fetchEdgeKVProxy } from './edgeone-kv'

export { formatSayDate, SAY_COMMENTS_ANCHOR, sayExcerpt, sayHref, sayImageUrl, sayLabel } from './say-display'

export const DEFAULT_SAY_ORIGIN = 'https://say.215320.xyz'

export function getSayOrigin() {
  const configured = process.env.SAY_API_URL ?? (process.env.NODE_ENV === 'production' ? DEFAULT_SAY_ORIGIN : undefined)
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

export const getSayData = cache(async (fresh = false) => {
  const proxy = await fetchEdgeKVProxy('say', undefined, fresh)
  if (proxy) {
    try {
      const snapshot = parseSaySnapshot(await proxy.json())
      if (snapshot) return { entries: snapshot.entries }
    } catch {}
  }
  const origin = getSayOrigin()
  if (!origin) return null
  // Retry transient origin failures once, without falling back to withdrawn content.
  for (const timeout of [3_000, 1_500]) {
    try {
      const response = await fetchUpstream(new URL(SAY_SNAPSHOT_PATH, origin), {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout),
      }, 'say')
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        if ([408, 500, 502, 503, 504].includes(response.status) && !response.headers.has('retry-after')) continue
        return null
      }
      const snapshot = parseSaySnapshot(await response.json())
      return snapshot ? { entries: snapshot.entries } : null
    } catch {
      // A timeout or interrupted body can occur even after receiving headers.
      continue
    }
  }
  return null
})
