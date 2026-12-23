import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { publishMainland } from '../ops/obsidian-publisher/mainland-publication.mjs'
import { advanceSnapshot } from '../ops/obsidian-publisher/snapshot-cycle.mjs'

const env = { MAINLAND_PUBLICATION_SECRET: 'test-only-key' }
const empty = { revision: 'b', entries: [] }

test('fixed endpoint, exact acknowledgement and sanitized failures', async () => {
  const send = (transport, version = 123, config = env) =>
    publishMainland('say', empty, version, { env: config, transport })
  let request
  assert.deepEqual(await send(async (url, init) => {
    request = { url, ...init }
    return Response.json({ ok: true, version: 123 })
  }), { ok: true, version: 123 })
  assert.equal(request.url, 'https://guanyan.me/api/publication')
  assert.equal(request.method, 'POST')
  assert.equal(request.redirect, 'error')
  assert.equal(request.headers.Authorization, 'Bearer test-only-key')
  assert.deepEqual(JSON.parse(request.body), { resource: 'say', version: 123, snapshot: empty })
  for (const v of [0, -1, 1.2, '1', Infinity, 2 ** 53]) {
    assert.equal((await send(null, v)).reason, 'invalid_version')
  }
  assert.equal((await send(null, 1, {})).reason, 'secret_missing')
  assert.equal((await send(() => Response.json({ ok: true, version: 124 }))).reason, 'invalid_confirmation')
  assert.equal((await send(() => new Response(null, { status: 409 }))).reason, 'stale_version')
  assert.deepEqual(await send(() => { throw Error(env.MAINLAND_PUBLICATION_SECRET) }),
    { ok: false, attempted: true, reason: 'request_error' })
})

for (const resource of ['say', 'posts']) {
  test(resource + ' backfills idle, retries persisted snapshot, supersedes failures and retires stale jobs', async t => {
    const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mainland-'))
    t.after(() => fs.rm(stateDir, { recursive: true, force: true }))
    const first = { revision: 'a', entries: [{ text: 'one' }] }
    let active = first
    let notifications = 0
    const sent = []
    let status = 503
    const cycle = (snapshot, now, config = env) => advanceSnapshot(snapshot, stateDir, {
      stateDir, now, url: 'https://example.org', token: 'test',
      transport: async (_, init) => {
        if (init.method === 'PUT') active = JSON.parse(init.body)
        return Response.json(active)
      },
      onPublished: () => notifications++,
      mainland: { resource, env: config, transport: async (_, init) => {
        const job = JSON.parse(init.body)
        sent.push(job)
        return Response.json({ ok: true, version: job.version }, { status })
      } },
    }, { snapshotPath: '/snapshot', parseSnapshot: value => value, mediaIds: () => new Set() })
    assert.equal(await cycle(first, 100000), 'waiting_for_stability')
    assert.equal(await cycle(first, 200000, {}), 'idle')
    assert.equal(sent.length, 0)
    assert.equal(await cycle(first, 300000), 'idle')
    const saved = await fs.readFile(path.join(stateDir, 'mainland-' + resource + '.json'), 'utf8')
    assert.deepEqual(JSON.parse(saved).snapshot, first)
    assert.ok(!saved.includes(env.MAINLAND_PUBLICATION_SECRET))
    await cycle(first, 310000)
    assert.deepEqual(sent[1], sent[0])
    assert.equal(notifications, 0)
    assert.equal(await cycle(empty, 1000), 'waiting_for_stability')
    assert.equal(await cycle(empty, 95000), 'published')
    assert.deepEqual(sent[2], { resource, snapshot: empty, version: 300001 })
    status = 200
    await cycle(empty, 96000)
    await cycle(empty, 97000)
    assert.deepEqual(sent[3], sent[2])
    assert.equal(sent.length, 4)
    status = 409
    await cycle(first, 98000)
    await cycle(first, 190000)
    await cycle(first, 191000)
    assert.equal(sent.length, 5)
    assert.equal(sent[4].version, 300002)
    assert.equal(notifications, 2)
  })
}
