import 'server-only'

export const EDGE_KV_PROXY_ENV = 'EDGE_KV_PROXY_URL'
export const EDGE_KV_KEYS = {
  posts: 'posts/snapshot',
  say: 'say/snapshot',
  workouts: 'workouts/snapshot',
  workoutRoutes: 'workouts/routes',
  media: 'media/snapshot',
} as const

export function getEdgeKVProxyUrl(resource: string): URL | null {
  const base = process.env[EDGE_KV_PROXY_ENV]?.trim()
  if (!base || !/^[A-Za-z0-9-]+$/.test(resource)) return null
  try {
    const url = new URL(base)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return null
    return new URL(resource, `${url.toString().replace(/\/$/, '')}/`)
  } catch { return null }
}

export async function fetchEdgeKVProxy(resource: string, signal?: AbortSignal): Promise<Response | null> {
  const url = getEdgeKVProxyUrl(resource)
  if (!url) return null
  // Bound only the proxy attempt. The workouts reader reuses its original
  // signal for the origin, so a slow KV must not exhaust that entire budget.
  const international = process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1' && url.hostname === 'blog.guanyan.me'
  const budget = international ? AbortSignal.timeout(450) : undefined
  const attempt = budget && signal ? AbortSignal.any([budget, signal]) : budget ?? signal ?? AbortSignal.timeout(1500)
  const started = performance.now()
  let outcome = 'error'
  try {
    const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: attempt, headers: { accept: 'application/json' } })
    outcome = response.headers.get('x-edge-kv') || String(response.status)
    if (response.ok) return response
    await response.body?.cancel()
    return null
  } catch {
    if (attempt.aborted) outcome = 'timeout'
    return null
  } finally {
    if (international && process.env.BLOG_UPSTREAM_TIMING === '1') {
      console.info(JSON.stringify({ event: 'blog_kv_headers', resource, outcome, durationMs: Math.round(performance.now() - started) }))
    }
  }
}
