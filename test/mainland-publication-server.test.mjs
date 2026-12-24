import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { publishMainland } from '../lib/mainland-publication.mjs'

const source = readFileSync(new URL('../edge-functions/kv-content/[[default]].js', import.meta.url), 'utf8')
const { default: edge } = await import('data:text/javascript,' + encodeURIComponent(source))
const secret = crypto.randomUUID()
const base = 'https://guanyan.me/kv-content/'
const empty = { version: 1, complete: true, revision: 'a'.repeat(64), entries: [] }
const now = new Date().toISOString()
const workouts = { schemaVersion: 1, lastUpdated: now, summary: {}, heatmap: [], activities: [] }
function setup(t) {
  const records = new Map()
  const state = { invalidations: 0, writes: 0 }
  const kv = {
    async get(key) { return records.get(key) ?? null },
    async put(key, value) {
      await new Promise(resolve => setImmediate(resolve))
      records.set(key, value)
      state.writes++
    },
  }
  const run = request => edge({ request, env: { MY_BLOG_KV: kv, MAINLAND_PUBLICATION_SECRET: secret } })
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (!options.method) return new Response(null, { status: 503 })
    assert.equal(options.method, 'PUT')
    assert.equal(options.redirect, 'error')
    assert.ok(url.startsWith(base))
    assert.ok(!JSON.stringify(options).includes(secret))
    return run(new Request(url, options))
  })
  const post = (version, snapshot = empty, resource = 'say', token = secret) =>
    publishMainland(new Request('https://guanyan.me/api/publication', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ version, resource, snapshot }),
    }), secret, () => state.invalidations++)
  return { post, state, records, kv, run }
}

test('all four published snapshots supersede ordinary cache only on mainland', async t => {
  const { post, run, records, state } = setup(t)
  const media = { version: 1, complete: true, revision: empty.revision, syncedAt: now, source: 'neodb', items: [] }
  for (const [resource, data] of Object.entries({ say: empty, posts: empty, workouts, media })) {
    const get = () => run(new Request(base + resource))
    const key = resource + '/snapshot'
    records.set(key, JSON.stringify({ fetchedAt: Date.now(), body: '{}' }))
    if (resource === 'workouts') assert.equal((await get()).status, 502)
    else assert.equal((await get()).headers.get('x-edge-kv'), 'hit')
    const version = resource === 'workouts' ? Date.parse(now) : 10
    assert.deepEqual(await (await post(version, data, resource)).json(), { ok: true, version })
    records.set(key, JSON.stringify({ fetchedAt: Date.now(), body: '{"cached":true}' }))
    const response = await get()
    assert.equal(response.headers.get('x-edge-kv'), 'published')
    assert.deepEqual(await response.json(), data)
    assert.deepEqual(await (await run(new Request('https://blog.guanyan.me/kv-content/' + resource))).json(), { cached: true })
  }
  assert.equal(state.invalidations, 4)
})

test('concurrent writes, retries, conflicts and failed writes', async t => {
  const { post, state, kv, run } = setup(t)
  const results = await Promise.all([post(20), post(20), post(20, Object.fromEntries(Object.entries(empty).reverse()))])
  assert.deepEqual(results.map(r => r.status), [200, 200, 200])
  assert.equal((await post(19)).status, 409)
  assert.equal(state.writes, 1)
  const changed = { ...empty, revision: 'b'.repeat(64) }
  assert.equal((await post(20, changed)).status, 409)
  kv.put = async () => { throw new Error(secret) }
  const failed = await post(21, changed)
  assert.equal(failed.status, 502)
  assert.ok(!(await failed.text()).includes(secret))
  assert.equal(state.invalidations, 3)
  assert.deepEqual(await (await run(new Request(base + 'say?published=1'))).json(), empty)
})

test('rejects invalid inputs before forwarding and unauthenticated direct writes', async t => {
  const { post, run, state } = setup(t)
  assert.equal((await post(1, empty, 'say', 'wrong')).status, 401)
  for (const version of [0, -1, 1.2, 2 ** 53, '1']) assert.equal((await post(version)).status, 400)
  for (const key of ['constructor', 'workoutRoutes', 'media', 'workouts']) assert.equal((await post(1, empty, key)).status, 400)
  assert.equal((await post(1, { ...workouts, activities: [{}] }, 'workouts')).status, 400)
  assert.equal((await post(1, { ...empty, complete: false })).status, 400)
  assert.equal((await post(1, { ...empty, junk: '中'.repeat(350000) })).status, 413)
  assert.equal(fetch.mock.callCount(), 0)
  const forged = new Request(base + 'say', { method: 'PUT', body: '{}', headers: { 'x-publication-signature': '0'.repeat(64) } })
  assert.equal((await run(forged)).status, 401)
  assert.equal(state.writes, 0)
})

test('unconfirmed writes never invalidate', async t => {
  const { post, state } = setup(t)
  fetch.mock.mockImplementation(async () => Response.json({ ok: true, version: 2 }))
  assert.equal((await post(1)).status, 502)
  assert.equal(state.invalidations, 0)
})

test('racing versions converge to the highest accepted version regardless of arrival order', async t => {
  const { post, run } = setup(t)
  const newest = { ...empty, revision: 'c'.repeat(64) }
  const [older, latest] = await Promise.all([post(5), post(6, newest)])
  assert.ok([200, 409].includes(older.status))
  assert.equal(latest.status, 200)
  assert.deepEqual(await (await run(new Request(base + 'say'))).json(), newest)
})

const activity = { type: 'Run', startedAt: now, distanceMeters: 10, durationSeconds: 5, elevationGainMeters: 0 }
function snapshotAt(offset, count) {
  return { ...workouts, lastUpdated: new Date(Date.parse(now) + offset).toISOString(),
    activities: Array.from({ length: count }, (_, id) => ({ ...activity, id })) }
}
function workoutReader(t, snapshot) {
  const { records, run } = setup(t)
  const publish = value => records.set('published/workouts', JSON.stringify({
    resource: 'workouts', version: Date.parse(value.lastUpdated), snapshot: value,
  }))
  if (snapshot) publish(snapshot)
  records.set('workouts/snapshot', JSON.stringify({ fetchedAt: Date.now(), body: '{"route":"private"}' }))
  const read = (query = '') => run(new Request(base + 'workouts' + query))
  const expire = () => {
    const record = JSON.parse(records.get('current/workouts'))
    records.set('current/workouts', JSON.stringify({ ...record, fetchedAt: Date.now() - 60001 }))
  }
  return { records, read, publish, expire }
}

test('workouts merge current reads, keep reconciliation separate and strip origin routes before caching', async t => {
  const old = snapshotAt(-2000, 5)
  const latest = snapshotAt(-1000, 6)
  const { records, read, publish } = workoutReader(t, old)
  const raw = records.get('published/workouts')
  fetch.mock.mockImplementation(async () => Response.json({
    ...latest, activities: latest.activities.map(a => ({ ...a, route: 'private' })),
  }))
  assert.deepEqual(await (await read('?published=1')).json(), old)
  assert.equal(fetch.mock.callCount(), 0)
  for (const response of await Promise.all([read(), read('?current=1'), read('?origin=https://example.org')])) {
    assert.equal(response.headers.get('x-edge-kv'), 'current')
    assert.deepEqual(await response.json(), latest)
  }
  assert.deepEqual(await (await read()).json(), latest)
  assert.equal(fetch.mock.callCount(), 1)
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url.origin, 'https://workouts.215320.xyz')
  assert.equal(url.search, '')
  assert.equal(options.cache, 'no-store')
  assert.equal(options.redirect, 'error')
  assert.ok(!records.get('current/workouts').includes('private'))
  assert.equal(records.get('published/workouts'), raw)
  const check = await read('?current=1&published=1')
  assert.equal(check.headers.get('x-edge-kv'), 'published')
  assert.deepEqual(await check.json(), old)
  publish(workouts)
  assert.deepEqual(await (await read('?current=1')).json(), workouts)
})

test('newer empty workouts survive expiry, origin rollback and outage without a push', async t => {
  const { read, expire } = workoutReader(t, snapshotAt(-2000, 5))
  const six = snapshotAt(-1000, 6)
  for (const expected of [six, workouts, six, null]) {
    fetch.mock.mockImplementation(async () => expected ? Response.json(expected) : Promise.reject(Error()))
    assert.deepEqual(await (await read()).json(), fetch.mock.callCount() === 1 ? six : workouts)
    expire()
  }
  assert.equal(fetch.mock.callCount(), 4)
})

test('older, equal, corrupt or unavailable origin cannot supersede published workouts', async t => {
  const { read, records } = workoutReader(t, workouts)
  const newer = snapshotAt(1000, 1)
  for (const value of [snapshotAt(-1, 1), snapshotAt(0, 1), snapshotAt(120000, 1),
    { ...newer, summary: { 2026: {} } }, { ...newer, heatmap: [{ date: '2026-02-30', activityCount: 1 }] },
    { ...newer, activities: [{ ...activity, id: 1, pace: -1 }] },
    { ...newer, activities: [{ ...activity, id: 1, coordinates: 'private' }] },
    { ...newer, activities: [...newer.activities, ...newer.activities] }, null]) {
    records.delete('current/workouts')
    fetch.mock.mockImplementation(async () => value ? Response.json(value) : new Response('{'))
    const result = await read()
    assert.equal(result.headers.get('x-edge-kv'), 'published')
    assert.deepEqual(await result.json(), workouts)
  }
})

test('no public workout copy means closed failure, never ordinary cache or unvalidated KV', async t => {
  const { read, records, publish } = workoutReader(t)
  assert.equal((await read('?published=1')).status, 404)
  const unsafe = snapshotAt(-1000, 1)
  unsafe.activities[0].route = 'private'
  publish(unsafe)
  records.set('current/workouts', JSON.stringify({ fetchedAt: Date.now(), snapshot: unsafe }))
  assert.equal((await read('?published=1')).status, 503)
  assert.equal((await read()).status, 502)
  fetch.mock.mockImplementation(async () => Response.json(workouts))
  assert.deepEqual(await (await read('?current=1')).json(), workouts)
})
