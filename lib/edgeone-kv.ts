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
  if (!base || !/^[a-z0-9-]+$/.test(resource)) return null
  try {
    const url = new URL(base)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return null
    return new URL(resource, `${url.toString().replace(/\/$/, '')}/`)
  } catch { return null }
}

export async function fetchEdgeKVProxy(resource: string, signal?: AbortSignal): Promise<Response | null> {
  const url = getEdgeKVProxyUrl(resource)
  if (!url) return null
  try {
    const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: signal ?? AbortSignal.timeout(1500), headers: { accept: 'application/json' } })
    return response.ok ? response : null
  } catch { return null }
}
