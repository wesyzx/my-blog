import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

// Node accepts redirect: 'error' even when the deployed Workers runtime rejects it.
test('deployed runtime enables redirect rejection for both the publication POST and verification GET', () => {
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'))
  assert.ok(config.compatibility_flags.includes('fetch_redirect_error'))
})
import worker from '../src/index.js'
import { createAndStoreSnapshot } from '../src/storage.js'

const now = new Date('2026-12-23T02:00:00.123Z')
const version = now.getTime()
const empty = {
  schemaVersion: 1, lastUpdated: now.toISOString(), summary: {}, heatmap: [], activities: [],
}
const published = snapshot => Response.json(snapshot, { headers: { 'x-edge-kv': 'published' } })
const missing = () => Response.json({ error: 'not_published' }, { status: 404 })

async function tick(env, cron = '*/5 * * * *') {
  const tasks = []
  await worker.scheduled({ cron }, env, { waitUntil: task => tasks.push(task) })
  await Promise.all(tasks)
}

function setup(t) {
  const objects = new Map()
  const calls = []
  const reads = []
  const logs = []
  t.mock.method(console, 'warn', (...args) => logs.push(args))
  const env = {
    SNAPSHOT_KEY: 'metrics',
    ROUTES_SNAPSHOT_KEY: 'tracks',
    MAINLAND_PUBLICATION_SECRET: 'private-token',
    DB: { prepare: () => ({ all: async () => ({ results: [{
      id: 'run', type: 'Run', startedAt: now.toISOString(), localDate: '2026-12-23',
      distanceMeters: 10, durationSeconds: 20, elevationGainMeters: 0, route: 'private-track',
    }] }) }) },
    SNAPSHOTS: {
      async put(key, body, metadata) {
        objects.set(key, JSON.parse(body))
        return metadata
      },
      async head(key) {
        reads.push(['head', key])
        return objects.has(key) ? { customMetadata: { lastUpdated: objects.get(key).lastUpdated } } : null
      },
      async get(key) {
        reads.push(['get', key])
        return { json: async () => structuredClone(objects.get(key)) }
      },
    },
  }
  const remote = { read: missing, post: () => Response.json({ ok: true, version }) }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return init.method === 'POST' ? remote.post() : remote.read()
  })
  return { env, objects, remote, calls, reads, logs }
}

test('failed immediate publication retries the original R2 version without routes or regeneration', async t => {
  const { env, objects, remote, calls, reads, logs } = setup(t)
  remote.post = () => new Response('private-error', { status: 503 })
  await createAndStoreSnapshot(env, now)
  assert.equal(objects.get('metrics').activities[0].route, 'private-track')
  assert.equal(objects.get('tracks').routes.length, 1)
  assert.deepEqual(logs, [['Mainland workouts', 'immediate', 'http_error', 503]])
  delete env.DB
  delete env.SNAPSHOTS.put
  objects.get('metrics').routes = ['private-track']
  objects.get('metrics').activities[0].polyline = 'private-track'
  objects.get('metrics').summary[2026].route = 'private-track'
  objects.get('metrics').heatmap[0].coordinates = ['private-track']
  remote.post = () => Response.json({ ok: true, version })
  await tick(env)
  assert.deepEqual(reads, [['head', 'metrics'], ['get', 'metrics']])
  assert.equal(calls[1].url, 'https://guanyan.me/kv-content/workouts?published=1')
  assert.equal(calls[1].init.cache, 'no-store')
  assert.equal(calls[1].init.redirect, 'error')
  assert.doesNotMatch(JSON.stringify(calls[1]), /private-/)
  assert.equal(calls[2].init.body, calls[0].init.body)
  assert.doesNotMatch(calls[2].init.body, /private-|route|polyline/i)
  const body = JSON.parse(calls[2].init.body)
  assert.equal(body.version, version)
  assert.equal(body.snapshot.activities[0].distanceMeters, 10)
  remote.read = () => published(body.snapshot)
  await tick(env)
  assert.equal(calls.length, 4)
  assert.equal(reads.filter(([method]) => method === 'get').length, 1)
  assert.equal(logs.length, 1)
})

test('older publication receives an empty withdrawal, newer or equal withdrawals win', async t => {
  const { env, objects, remote, calls } = setup(t)
  objects.set('metrics', empty)
  remote.read = () => published({ ...empty, lastUpdated: new Date(version - 1).toISOString() })
  await tick(env)
  assert.deepEqual(JSON.parse(calls[1].init.body), { resource: 'workouts', version, snapshot: empty })
  objects.set('metrics', { ...empty, activities: [{ id: 'old' }] })
  for (const offset of [0, 1]) {
    remote.read = () => published({ ...empty, lastUpdated: new Date(version + offset).toISOString() })
    await tick(env)
  }
  assert.equal(calls.filter(call => call.init.method === 'POST').length, 1)
})

test('ambiguous reads, missing R2 and missing credentials never initiate a write', async t => {
  const { env, objects, remote, calls, logs } = setup(t)
  await tick(env)
  objects.set('metrics', empty)
  for (const read of [
    () => Response.json(empty), () => published({ ...empty, lastUpdated: 'invalid' }),
    () => new Response(null, { status: 404 }), () => new Response(null, { status: 503 }),
    () => { throw new Error('private-error') },
  ]) {
    remote.read = read
    await tick(env)
  }
  remote.read = missing
  objects.set('metrics', { ...empty, lastUpdated: 'invalid' })
  await tick(env)
  delete env.MAINLAND_PUBLICATION_SECRET
  await tick(env)
  assert.equal(calls.length, 7)
  assert.ok(calls.every(call => call.init.method !== 'POST'))
  assert.doesNotMatch(JSON.stringify(logs), /private-/)
})

test('rechecks the R2 body after HEAD and respects a concurrent publication conflict', async t => {
  const { env, objects, remote, calls, logs } = setup(t)
  remote.read = () => published(empty)
  env.SNAPSHOTS.head = async () => ({ customMetadata: { lastUpdated: new Date(version + 1).toISOString() } })
  objects.set('metrics', { ...empty, lastUpdated: new Date(version - 1).toISOString() })
  await tick(env)
  assert.equal(calls.length, 1)
  objects.set('metrics', { ...empty, lastUpdated: new Date(version + 2).toISOString() })
  remote.post = () => new Response(null, { status: 409 })
  await tick(env)
  assert.equal(calls.length, 3)
  assert.equal(JSON.parse(calls[2].init.body).version, version + 2)
  assert.deepEqual(logs, [])
})

test('six-hour schedule still generates both objects and publishes immediately', async t => {
  const { env, objects, calls } = setup(t)
  await tick(env, '17 */6 * * *')
  assert.equal(objects.size, 2)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.method, 'POST')
})
