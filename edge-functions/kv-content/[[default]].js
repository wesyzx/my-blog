/** Independent EdgeOne Makers function for bounded JSON content snapshots. */
const MAX_BYTES = 1024 * 1024
const FRESH_MS = 5 * 60 * 1000
const STALE_MS = 30 * 1000
const REFRESH_SECRET = 'EDGE_KV_REFRESH_SECRET'
const ROUTES = {
  posts: { key: 'posts/snapshot', path: '/v1/snapshot', origin: 'https://posts.215320.xyz', noStale: true },
  say: { key: 'say/snapshot', path: '/v1/snapshot', origin: 'https://say.215320.xyz', noStale: true },
  workouts: { key: 'workouts/snapshot', path: '/v1/workouts.json', origin: 'https://workouts.215320.xyz' },
  workoutRoutes: { key: 'workouts/routes', path: '/v1/routes.json', origin: 'https://workouts.215320.xyz' },
  media: { key: 'media/snapshot', path: '/v1/snapshot', origin: 'https://media.215320.xyz' },
}
const ALIASES = { 'workouts-routes': 'workoutRoutes', shelf: 'media' }
const inFlight = new Map()
const generations = new Map()

function binding(context) {
  const candidates = [context.env?.MY_BLOG_KV, globalThis.MY_BLOG_KV]
  return candidates.find((value) => value && typeof value.get === 'function' && typeof value.put === 'function') || null
}
function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...extra } })
}
function snapshotResponse(body, marker) {
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Edge-KV': marker } })
}
function nextGeneration(key) {
  const generation = (generations.get(key) || 0) + 1
  generations.set(key, generation)
  return generation
}
function validBody(body) {
  if (typeof body !== 'string' || new TextEncoder().encode(body).byteLength > MAX_BYTES) return false
  const parsed = JSON.parse(body)
  return parsed !== null && typeof parsed === 'object'
}
async function fetchSnapshot(route) {
  const response = await fetch(new URL(route.path, route.origin), {
    headers: { accept: 'application/json' }, redirect: 'error',
    signal: globalThis.AbortSignal?.timeout?.(3500),
  })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
    void response.body?.cancel().catch(() => {})
    throw new Error('upstream_unavailable')
  }
  // Enforce the same limit on decoded bytes even for compressed or chunked data.
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let length = 0
  let body = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_BYTES) throw new Error('snapshot_too_large')
      body += decoder.decode(value, { stream: true })
    }
    body += decoder.decode()
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  if (!validBody(body)) throw new Error('invalid_snapshot')
  return body
}
async function storeSnapshot(kv, key, body, generation) {
  const stored = JSON.stringify({ fetchedAt: Date.now(), body })
  if (new TextEncoder().encode(stored).byteLength >= MAX_BYTES || (generations.get(key) || 0) !== generation) return false
  await kv.put(key, stored)
  return true
}
function startBackgroundRefresh(kv, route, context) {
  if (typeof context.waitUntil !== 'function' || inFlight.has(route.key)) return false
  context.waitUntil(refreshOnMiss(kv, route).catch(() => {}))
  return true
}
async function refreshOnMiss(kv, route) {
  if (inFlight.has(route.key)) return inFlight.get(route.key)
  const generation = generations.get(route.key) || 0
  const task = fetchSnapshot(route).then(async (body) => { await storeSnapshot(kv, route.key, body, generation).catch(() => {}); return body }).finally(() => {
    if (inFlight.get(route.key) === task) inFlight.delete(route.key)
  })
  inFlight.set(route.key, task)
  return task
}

export default async function onRequest(context) {
  const url = new URL(context.request.url)
  const international = url.hostname === 'blog.guanyan.me'
  const requested = url.pathname.split('/').filter(Boolean).at(-1)
  const name = ALIASES[requested] || requested
  const route = ROUTES[name]
  if (!Object.hasOwn(ROUTES, name) || !route || !['GET', 'POST'].includes(context.request.method)) return json({ error: 'not_found' }, 404)
  if (context.request.method === 'POST') {
    // A missing secret disables refresh without revealing whether KV is bound.
    const configured = context.env?.[REFRESH_SECRET]
    if (typeof configured !== 'string' || !configured) return json({ error: 'not_found' }, 404)
    const supplied = context.request.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
    if (!supplied || supplied !== configured) return json({ error: 'unauthorized' }, 401)
  }

  const kv = binding(context)
  if (!kv) return json({ error: 'kv_unavailable' }, 503, { 'X-Edge-KV': 'disabled' })

  if (context.request.method === 'POST') {
    const generation = nextGeneration(route.key)
    inFlight.delete(route.key)
    try {
      const body = await fetchSnapshot(route)
      if (!await storeSnapshot(kv, route.key, body, generation)) throw new Error('not_stored')
      return json({ ok: true, resource: name, key: route.key })
    } catch { return json({ error: 'refresh_failed' }, 502) }
  }

  try {
    const raw = await kv.get(route.key)
    if (raw) {
      const record = JSON.parse(typeof raw === 'string' ? raw : String(raw))
      const body = record?.body
      const age = Date.now() - record?.fetchedAt
      if (typeof record?.fetchedAt === 'number' && validBody(String(body))) {
        if (age <= FRESH_MS) {
          if (international && age > FRESH_MS - STALE_MS) startBackgroundRefresh(kv, route, context)
          return snapshotResponse(String(body), 'hit')
        }
        if (international && !route.noStale && age <= FRESH_MS + STALE_MS && typeof context.waitUntil === 'function') {
          startBackgroundRefresh(kv, route, context)
          return snapshotResponse(String(body), 'stale')
        }
      }
    }
  } catch {}

  try { return snapshotResponse(await refreshOnMiss(kv, route), 'miss') } catch { return json({ error: 'upstream_unavailable' }, 502, { 'X-Edge-KV': 'error' }) }
}
