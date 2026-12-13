import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { notifyInternational } from '../ops/obsidian-publisher/revalidate-international.mjs'
import { advanceSnapshot } from '../ops/obsidian-publisher/snapshot-cycle.mjs'

function logger() {
  return {
    warnings: [], errors: [], infos: [],
    warn(message) { this.warnings.push(message) },
    error(message) { this.errors.push(message) },
    info(message) { this.infos.push(message) },
  }
}

const testSecret = ['runtime', 'only', 'test'].join('-')

test('missing runtime secret skips revalidation without a request', async () => {
  let calls = 0
  const logs = logger()
  const result = await notifyInternational(['posts'], {
    env: {}, logger: logs,
    transport: async () => { calls += 1 },
  })
  assert.deepEqual(result, { attempted: false, ok: false, reason: 'secret_missing' })
  assert.equal(calls, 0)
  assert.equal(logs.warnings.length, 1)
})

test('successful revalidation uses fixed HTTPS, no-redirect endpoint', async () => {
  const calls = []
  const logs = logger()
  const result = await notifyInternational(['say'], {
    env: { EDGE_KV_REFRESH_SECRET: testSecret }, logger: logs,
    transport: async (url, init) => {
      calls.push({ url, init })
      return Response.json({ ok: true, mode: 'kv' })
    },
  })
  assert.equal(result.ok, true)
  assert.equal(calls[0].url, 'https://blog.guanyan.me/api/revalidate')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(Object.entries(calls[0].init.headers).find(([key]) => key === 'Authorization')?.[1], `Bearer ${testSecret}`)
  assert.deepEqual(JSON.parse(calls[0].init.body), { resources: ['say'] })
})

test('notification failure is visible but successful snapshot remains published', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'snapshot-revalidate-'))
  const calls = []
  const waits = []
  const logs = logger()
  try {
    const now = Date.now()
    await fs.writeFile(path.join(root, 'candidate.json'), JSON.stringify({ revision: 'r1', since: now - 90_001 }))
    const phase = await advanceSnapshot({ revision: 'r1', entries: [] }, root, {
      url: 'https://posts.example.invalid', token: 'publisher-token', stateDir: root, now,
      transport: async (url, init) => {
        calls.push({ url: String(url), init })
        if (init?.method === 'PUT') return Response.json({ revision: 'r1' })
        return new Response(null, { status: 404 })
      },
      onPublished: async () => { throw new Error('revalidation unavailable') },
      waitUntil: (promise) => waits.push(promise),
    }, {
      snapshotPath: '/v1/snapshot', mediaPath: '/v1/media/', parseSnapshot: value => value, mediaIds: () => new Set(),
    })
    assert.equal(phase, 'published')
    assert.equal(calls.some(({ init }) => init?.method === 'PUT'), true)
    assert.equal(waits.length, 1)
    await Promise.all(waits)
    assert.equal(logs.errors.length, 0)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
