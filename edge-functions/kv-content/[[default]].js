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
async function fetchSnapshot(route, noStore = false) {
  const response = await fetch(new URL(route.path, route.origin), {
    ...(noStore ? { cache: 'no-store' } : {}),
    headers: { accept: 'application/json' }, redirect: 'error',
    signal: globalThis.AbortSignal?.timeout?.(3500),
  })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
    void response.body?.cancel().catch(() => {})
    throw new Error('upstream_unavailable')
  }
  return readBody(response)
}
async function readBody(response) {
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
      if (length > MAX_BYTES) throw new RangeError('snapshot_too_large')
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

// Standalone Makers entry. Keep the public contract aligned with lib/mainland-publication.mjs.
const workoutTypes = new Set(['Run', 'Ride', 'Swim', 'Hike', 'Walk', 'Stairs', 'Stretch', 'JumpRope', 'Workout'])
const currentKey = 'current/workouts'
const currentTTL = 60_000
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false
  return Number.isFinite(Date.parse(value)) && validDay(value.slice(0, 10))
}
function validDay(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
}
const metric = value => Number.isFinite(value) && value >= 0
const count = value => Number.isSafeInteger(value) && value >= 0

const only = (record, fields) => Object.keys(record).every(key => fields.includes(key))
const optionalMetrics = ['flightsClimbed', 'stepsClimbed', 'pace', 'activeEnergyKcal',
  'averageHeartRateBpm', 'maxHeartRateBpm', 'averageCadenceRpm']

// The public snapshot contains only the latest 50 activities, but all years.
function validWorkouts(data) {
  if (!object(data) || !only(data, ['schemaVersion', 'lastUpdated', 'summary', 'activities', 'heatmap']) ||
      data.schemaVersion !== 1 || !timestamp(data.lastUpdated) || !object(data.summary) ||
      !Array.isArray(data.activities) || data.activities.length > 50 || !Array.isArray(data.heatmap)) return false
  const ids = new Set()
  const dates = new Set()
  return Object.entries(data.summary).every(([year, s]) =>
    object(s) && only(s, ['year', 'totalActivities', 'totalDistanceMeters', 'totalDurationSeconds',
      'totalElevationGainMeters', 'totalActiveEnergyKcal', 'activeEnergyActivityCount']) &&
    Number.isInteger(s.year) && String(s.year) === year && s.year >= 2000 && s.year <= 2200 &&
    count(s.totalActivities) && metric(s.totalDistanceMeters) && metric(s.totalDurationSeconds) &&
    metric(s.totalElevationGainMeters) && (s.totalActiveEnergyKcal === undefined || metric(s.totalActiveEnergyKcal)) &&
    (s.activeEnergyActivityCount === undefined || count(s.activeEnergyActivityCount))) &&
    data.heatmap.every(day => {
      if (!object(day) || !only(day, ['date', 'activityCount', 'distanceMeters']) ||
           !validDay(day.date) ||
          dates.has(day.date) || !count(day.activityCount) || (day.distanceMeters !== undefined && !metric(day.distanceMeters))) return false
      dates.add(day.date)
      return true
    }) && data.activities.every(a => {
      if (!object(a) || !(typeof a.id === 'string' && a.id.trim() || Number.isSafeInteger(a.id)) ||
          ids.has(String(a.id)) || typeof a.type !== 'string' || !workoutTypes.has(a.type) ||
          !timestamp(a.startedAt) || !metric(a.distanceMeters) || !metric(a.durationSeconds) ||
          !metric(a.elevationGainMeters) || !only(a, ['id', 'type', 'startedAt', 'distanceMeters',
            'durationSeconds', 'elevationGainMeters', ...optionalMetrics])) return false
      ids.add(String(a.id))
      return optionalMetrics.every(key => a[key] === undefined || metric(a[key]))
    })
}

function workoutSnapshot(snapshot) {
  if (!validWorkouts(snapshot)) throw new Error('invalid_workouts')
  const version = Date.parse(snapshot.lastUpdated)
  if (version <= 0 || version > Date.now() + 60_000) throw new Error('invalid_version')
  return { version, snapshot }
}

async function originWorkouts() {
  const snapshot = JSON.parse(await fetchSnapshot(ROUTES.workouts, true))
  // Only the fixed origin may include a route. Never persist or serve it here.
  if (Array.isArray(snapshot.activities)) {
    for (const activity of snapshot.activities) delete activity.route
  }
  return workoutSnapshot(snapshot)
}

async function currentWorkouts(kv) {
  let cached
  try {
    const record = JSON.parse(await kv.get(currentKey))
    cached = workoutSnapshot(record.snapshot)
    const age = Date.now() - record.fetchedAt
    if (Number.isSafeInteger(record.fetchedAt) && age >= 0 && age < currentTTL) return cached
  } catch {}
  // Expiry triggers revalidation, including for empty withdrawals. Retain the
  // highest valid generation if the origin fails or serves an older object.
  const origin = await originWorkouts().catch(() => null)
  if (!origin) return cached
  const best = cached && cached.version >= origin.version ? cached : origin
  try {
    const stored = JSON.stringify({ fetchedAt: Date.now(), snapshot: best.snapshot })
    if (new TextEncoder().encode(stored).length < MAX_BYTES) await kv.put(currentKey, stored)
  } catch {}
  return best
}

function sharedWorkouts(kv) {
  if (!inFlight.has(currentKey)) {
    const task = currentWorkouts(kv).finally(() => inFlight.delete(currentKey))
    inFlight.set(currentKey, task)
  }
  return inFlight.get(currentKey)
}

async function readWorkouts(kv, publishedKey, publishedOnly, disabled) {
  let published
  try {
    const raw = disabled ? null : await kv.get(publishedKey)
    if (raw != null) {
      const entry = publication(raw, 'workouts')
      published = workoutSnapshot(entry.snapshot)
      if (entry.version !== published.version) throw new Error('version_mismatch')
    }
  } catch {
    published = null
    if (publishedOnly) return json({ error: 'publication_unavailable' }, 503)
  }
  if (publishedOnly && !published) return json({ error: 'not_published' }, 404)
  if (!publishedOnly) {
    const current = await sharedWorkouts(kv)
    if (current && (!published || current.version > published.version)) {
      return snapshotResponse(JSON.stringify(current.snapshot), 'current')
    }
  }
  if (published) return snapshotResponse(JSON.stringify(published.snapshot), 'published')
  return json({ error: 'upstream_unavailable' }, 502)
}

// Per-isolate serialization only. KV get/put is not a distributed CAS.
const writes = new Map()
function publication(raw, name) {
  const value = JSON.parse(raw)
  if (value?.resource !== name || !Number.isSafeInteger(value.version) || value.version <= 0 ||
      !value.snapshot || typeof value.snapshot !== 'object' || Array.isArray(value.snapshot)) throw new Error()
  return value
}
async function putPublication(context, name, key) {
  const secret = context.env?.MAINLAND_PUBLICATION_SECRET
  if (typeof secret !== 'string' || !secret.trim()) return json({ ok: false }, 404)
  const request = context.request
  const signature = request.headers.get('x-publication-signature')
  if (!signature || !/^[a-f0-9]{64}$/.test(signature)) return json({ ok: false }, 401)
  if (Number(request.headers.get('content-length')) >= MAX_BYTES) return json({ ok: false }, 413)
  let raw, version
  try {
    raw = await readBody(request)
    const encoder = new TextEncoder()
    const bytes = encoder.encode(raw)
    if (bytes.length >= MAX_BYTES) return json({ ok: false }, 413)
    const hmac = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
    const mac = Uint8Array.from(signature.match(/../g), pair => parseInt(pair, 16))
    if (!await crypto.subtle.verify('HMAC', hmac, mac, bytes)) return json({ ok: false }, 401)
    version = publication(raw, name).version
  } catch (error) { return json({ ok: false }, error instanceof RangeError ? 413 : 400) }

  const kv = binding(context)
  if (!kv) return json({ ok: false }, 503)
  const task = (writes.get(key) || Promise.resolve()).then(async () => {
    try {
      const current = await kv.get(key)
      if (current != null) {
        const previous = publication(current, name)
        if (previous.version > version || (previous.version === version && current !== raw)) return json({ ok: false }, 409)
        if (previous.version === version) return json({ ok: true, version })
      }
      await kv.put(key, raw)
      if (await kv.get(key) !== raw) return json({ ok: false }, 503)
      return json({ ok: true, version })
    } catch { return json({ ok: false }, 503) }
  })
  writes.set(key, task)
  try { return await task } finally { if (writes.get(key) === task) writes.delete(key) }
}

export default async function onRequest(context) {
  const url = new URL(context.request.url)
  const international = url.hostname === 'blog.guanyan.me'
  const requested = url.pathname.split('/').filter(Boolean).at(-1)
  const name = ALIASES[requested] || requested
  const route = ROUTES[name]
  const mainland = url.origin === 'https://guanyan.me' && Object.hasOwn(ROUTES, name) && name !== 'workoutRoutes'
  const publishedKey = 'published/' + name
  if (context.request.method === 'PUT' && mainland && url.pathname === '/kv-content/' + name) {
    return putPublication(context, name, publishedKey)
  }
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

  if (mainland && url.pathname.startsWith('/kv-content/')) {
    const disabled = context.env?.MAINLAND_PUBLICATION_DISABLED === '1'
    if (name === 'workouts') return readWorkouts(kv, publishedKey, url.searchParams.get('published') === '1', disabled)
    try {
      const raw = disabled ? null : await kv.get(publishedKey)
      if (raw != null) return snapshotResponse(JSON.stringify(publication(raw, name).snapshot), 'published')
      // A fresh reader performs its own origin fallback. Avoid a duplicate
      // request and never treat a five-minute cache entry as a publication.
      if (url.searchParams.get('published') === '1') return json({ error: 'not_published' }, 404)
      if (disabled) return snapshotResponse(await fetchSnapshot(route), 'bypass')
    } catch { return json({ error: 'publication_unavailable' }, 503) }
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
