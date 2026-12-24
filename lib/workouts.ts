import 'server-only'
import { fetchUpstream } from '@/lib/fetch-upstream'
import { normalizeRoutesData, normalizeWorkoutsData } from '@/lib/workouts-schema'
import { EDGE_KV_KEYS, fetchEdgeKVProxy } from '@/lib/edgeone-kv'

const DEFAULT_ORIGIN = 'https://workouts.215320.xyz'
const LEGACY_ORIGIN = 'https://workouts.wesyzx.workers.dev'
const WORKOUTS_PATH = '/v1/workouts.json'
const ROUTES_PATH = '/v1/routes.json'
const UPSTREAM_TIMEOUT_MS = 5_000
const FRESH_MS = 60_000
const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024

type SnapshotResult<T> = { ok: true; data: T }
  | { ok: false; status: 502 | 503 | 504; error: string }

function configuredUrl(value: string, path: string): URL | null {
  let url: URL
  try {
    url = new URL(value === LEGACY_ORIGIN + path ? DEFAULT_ORIGIN + path : value)
  } catch {
    return null
  }
  if (url.username || url.password || url.hash) return null
  // HTTP is only for local test and preview servers.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url : null
}

function workoutsUrl() {
  return configuredUrl(process.env.WORKOUTS_API_URL?.trim() || DEFAULT_ORIGIN + WORKOUTS_PATH, WORKOUTS_PATH)
}

function routesUrl() {
  const override = process.env.WORKOUTS_ROUTES_API_URL?.trim()
  if (override) return configuredUrl(override, ROUTES_PATH)

  const workouts = workoutsUrl()
  if (!workouts?.pathname.endsWith('/workouts.json') || workouts.search) return null
  return new URL('routes.json', workouts)
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status !== 200
    || response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json'
    || !response.body
    || Number(response.headers.get('content-length')) > MAX_SNAPSHOT_BYTES) {
    await response.body?.cancel()
    throw new Error('Unexpected snapshot response')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_SNAPSHOT_BYTES) throw new Error('Snapshot too large')
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

function snapshotReader<T>(getUrl: () => URL | null, normalize: (payload: unknown) => T | null, kvKey: string) {
  // Cache validated successes and share in-flight reads within the runtime.
  // Next's fetch cache would cache the raw 200 before schema validation.
  let cached: { url: string; expires: number; result: Promise<SnapshotResult<T>> } | undefined

  return async (fresh = false): Promise<SnapshotResult<T>> => {
    const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    const proxy = await fetchEdgeKVProxy(kvKey === EDGE_KV_KEYS.workoutRoutes ? 'workoutRoutes' : 'workouts', signal, fresh)
    if (proxy) {
      try {
        const data = normalize(await proxy.json())
        if (data) return { ok: true, data }
      } catch {}
    }
    const url = getUrl()
    if (!url) return { ok: false, status: 503, error: 'snapshot_not_configured' }
    if (!fresh && cached?.url === url.href && Date.now() < cached.expires) return cached.result

    const result = (async (): Promise<SnapshotResult<T>> => {
      try {
        const response = await fetchUpstream(url, {
          cache: 'no-store',
          credentials: 'omit',
          headers: { accept: 'application/json' },
          redirect: 'error',
          signal,
        }, 'workouts')
        const data = normalize(await readJson(response))
        if (!data) throw new Error('Invalid snapshot contract')
        return { ok: true, data }
      } catch {
        return signal.aborted
          ? { ok: false, status: 504, error: 'snapshot_timeout' }
          : { ok: false, status: 502, error: 'snapshot_unavailable' }
      }
    })()
    if (fresh) return result
    const entry = { url: url.href, expires: Infinity, result }
    cached = entry
    const snapshot = await result
    if (snapshot.ok) entry.expires = Date.now() + FRESH_MS
    else if (cached === entry) cached = undefined
    return snapshot
  }
}

export const getWorkoutsData = snapshotReader(workoutsUrl, normalizeWorkoutsData, EDGE_KV_KEYS.workouts)
export const getWorkoutRoutes = snapshotReader(routesUrl, normalizeRoutesData, EDGE_KV_KEYS.workoutRoutes)

export function workoutSnapshotResponse<T>(
  result: SnapshotResult<T>,
  request: Request,
  resource: 'workouts' | 'routes',
) {
  if (!result.ok) {
    return Response.json({ error: result.error }, {
      status: result.status,
      headers: { 'Cache-Control': 'no-store' },
    })
  }
  const mainland = process.env.EDGEONE_MAINLAND_PAGE_CACHE === '1' &&
    process.env.BLOG_WORKERS_BUILD !== '1' && request.headers.get('host') === 'guanyan.me'
  const cacheControl = mainland
    ? { workouts: 'public, max-age=0, s-maxage=30', routes: 'public, max-age=60, s-maxage=300' }[resource]
    : 'public, max-age=30, s-maxage=60'
  return Response.json(result.data, { headers: { 'Cache-Control': cacheControl } })
}
