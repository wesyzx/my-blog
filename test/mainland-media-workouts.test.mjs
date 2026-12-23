import test from 'node:test'
import assert from 'node:assert/strict'
import { createAndStoreSnapshot } from '../cloudflare/workouts/src/storage.js'
import { publishShelf } from '../scripts/sync-neodb-shelf.mjs'

const now = new Date('2026-12-23T01:00:00.123Z')
const endpoint = 'https://guanyan.me/api/publication'
const secret = 'test-mainland'
function checkPost({ url, init }, resource) {
  assert.equal(url, endpoint)
  assert.equal(init.method, 'POST')
  assert.equal(init.redirect, 'error')
  assert.equal(init.headers.Authorization, 'Bearer ' + secret)
  const body = JSON.parse(init.body)
  assert.equal(body.resource, resource)
  assert.equal(body.version, now.getTime())
  assert.ok(!init.body.includes(secret))
  return body.snapshot
}

test('workouts require both writes and exclude private fields and all routes', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return new Response(null, { status: 409 })
  })
  const results = [{
    id: 'a', sourceActivityId: 'private-id', route: 'private-polyline',
    type: 'run', startedAt: now.toISOString(), localDate: '2026-12-23',
    distanceMeters: 100, durationSeconds: 42, elevationGainMeters: 0,
  }]
  const env = {
    DB: { prepare: () => ({ all: async () => ({ results }) }) },
    SNAPSHOTS: { put: async () => ({}) },
  }
  await createAndStoreSnapshot(env, now)
  env.MAINLAND_PUBLICATION_SECRET = secret
  let writes = 0
  env.SNAPSHOTS.put = async () => ++writes === 2 ? null : {}
  await createAndStoreSnapshot(env, now)
  assert.equal(calls.length, 0)
  const original = await createAndStoreSnapshot(env, now)
  assert.equal(original.activities[0].route, 'private-polyline')
  assert.equal(calls.length, 1)
  const snapshot = checkPost(calls[0], 'workouts')
  assert.doesNotMatch(calls[0].init.body, /private-|route/i)
  assert.equal(snapshot.activities[0].distanceMeters, 100)
  assert.deepEqual(snapshot.summary, original.summary)
  assert.deepEqual(snapshot.heatmap, original.heatmap)
})

test('media requires confirmed readback, keeps international notification and retries original version', async t => {
  for (const key of ['MAINLAND_PUBLICATION_SECRET', 'EDGE_KV_REFRESH_SECRET']) {
    const old = process.env[key]
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old })
  }
  process.env.MAINLAND_PUBLICATION_SECRET = secret
  process.env.EDGE_KV_REFRESH_SECRET = 'test-international'
  const calls = []
  let active
  let confirm = false
  const config = { publishUrl: 'https://shelf.example.org', publishToken: 'test-shelf', imageDir: '.' }
  const payload = { syncedAt: now.toISOString(), source: 'neodb', items: [] }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === config.publishUrl + '/v1/snapshot') {
      if (init.method === 'PUT') {
        active = JSON.parse(init.body)
        return Response.json({ revision: active.revision })
      }
      return active && confirm ? Response.json(active) : new Response(null, { status: 404 })
    }
    calls.push({ url, init })
    return Response.json({ ok: true, version: now.getTime() })
  })
  await publishShelf(payload, config)
  assert.deepEqual(calls.map(c => c.url), ['https://blog.guanyan.me/api/revalidate'])
  confirm = true
  active = null
  await publishShelf(payload, config)
  assert.deepEqual(checkPost(calls[2], 'media'), active)
  await publishShelf({ ...payload, syncedAt: new Date(0).toISOString() }, config)
  assert.deepEqual(checkPost(calls[3], 'media'), active)
  assert.equal(calls.length, 4)
})
