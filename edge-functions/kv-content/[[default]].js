/** Independent EdgeOne Makers function for bounded JSON content snapshots. */
const MAX_BYTES = 1024 * 1024
const FRESH_MS = 5 * 60 * 1000
const REFRESH_SECRET = 'EDGE_KV_REFRESH_SECRET'
const ROUTES = {
  posts: { key: 'posts/snapshot', path: '/v1/snapshot', origin: 'https://posts.215320.xyz' },
  say: { key: 'say/snapshot', path: '/v1/snapshot', origin: 'https://say.215320.xyz' },
  workouts: { key: 'workouts/snapshot', path: '/v1/workouts.json', origin: 'https://workouts.215320.xyz' },
  workoutRoutes: { key: 'workouts/routes', path: '/v1/routes.json', origin: 'https://workouts.215320.xyz' },
  media: { key: 'media/snapshot', path: '/v1/snapshot', origin: 'https://media.215320.xyz' },
}
const ALIASES = { 'workouts-routes': 'workoutRoutes', shelf: 'media' }

function binding(context) {
  const candidates = [context.env?.MY_BLOG_KV, globalThis.MY_BLOG_KV]
  return candidates.find((value) => value && typeof value.get === 'function' && typeof value.put === 'function') || null
}
function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...extra } })
}
export default async function onRequest(context) {
  const url = new URL(context.request.url)
  const requested = url.pathname.split('/').filter(Boolean).at(-1)
  const name = ALIASES[requested] || requested
  const route = ROUTES[name]
  if (!route || !['GET', 'POST'].includes(context.request.method)) return json({ error: 'not_found' }, 404)
  const kv = binding(context)
  if (!kv) return json({ error: 'kv_unavailable' }, 503, { 'X-Edge-KV': 'disabled' })
  const key = route.key
  if (context.request.method === 'POST') {
    const supplied = context.request.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
    if (!supplied || supplied !== context.env?.[REFRESH_SECRET]) return json({ error: 'unauthorized' }, 401)
    try {
      const response = await fetch(new URL(route.path, route.origin), { headers: { accept: 'application/json' }, redirect: 'error' })
      if (!response.ok) return json({ error: 'upstream_unavailable' }, 502)
      const body = await response.text()
      const parsed = JSON.parse(body)
      if (!parsed || typeof parsed !== 'object' || new TextEncoder().encode(body).byteLength > MAX_BYTES) return json({ error: 'invalid_snapshot' }, 502)
      await kv.put(key, JSON.stringify({ fetchedAt: Date.now(), body }))
      return json({ ok: true, resource: name, key })
    } catch { return json({ error: 'refresh_failed' }, 502) }
  }
  try {
    const raw = await kv.get(key)
    if (raw) {
      const record = JSON.parse(typeof raw === 'string' ? raw : String(raw))
      if (typeof record.fetchedAt === 'number' && Date.now() - record.fetchedAt <= FRESH_MS && record.body != null && new TextEncoder().encode(String(record.body)).byteLength <= MAX_BYTES) {
        return new Response(String(record.body), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Edge-KV': 'hit' } })
      }
    }
  } catch {}
  try {
    const response = await fetch(new URL(route.path, route.origin), { headers: { accept: 'application/json' }, redirect: 'error' })
    if (!response.ok) return new Response(response.body, { status: response.status, headers: { 'X-Edge-KV': 'fallback' } })
    const body = await response.text()
    JSON.parse(body)
    if (new TextEncoder().encode(body).byteLength > MAX_BYTES) throw new Error('snapshot_too_large')
    JSON.parse(body)
    const stored = JSON.stringify({ fetchedAt: Date.now(), body })
    const storedBytes = new TextEncoder().encode(stored).byteLength
    if (storedBytes < MAX_BYTES) {
      const task = kv.put(key, stored).catch(() => {})
      if (typeof context.waitUntil === 'function') context.waitUntil(task)
    }
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Edge-KV': 'miss' } })
  } catch {
    return json({ error: 'upstream_unavailable' }, 502, { 'X-Edge-KV': 'error' })
  }
}
