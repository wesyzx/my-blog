import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { publishMainland as send } from '../ops/obsidian-publisher/mainland-publication.mjs'
import { publishMainland as receive } from '../lib/mainland-publication.mjs'

const source = readFileSync(new URL('../edge-functions/kv-content/[[default]].js', import.meta.url), 'utf8')
const { default: edge } = await import(`data:text/javascript,${encodeURIComponent(source)}`)

test('publisher → Next → mainland KV survives an outage, withdrawal and a late delivery', async t => {
  const records = new Map()
  const env = { MAINLAND_PUBLICATION_SECRET: randomUUID(), MY_BLOG_KV: {
    get: async key => records.get(key), put: async (key, value) => records.set(key, value),
  } }
  let invalidations = 0, origin = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url) !== 'https://guanyan.me/kv-content/say' || init.method !== 'PUT') {
      origin++
      throw Error('origin offline')
    }
    return edge({ request: new Request(url, init), env })
  })
  const transport = (url, init) => receive(new Request(url, init), env.MAINLAND_PUBLICATION_SECRET, () => invalidations++)
  const read = () => edge({ request: new Request('https://guanyan.me/kv-content/say?published=1'), env })
  assert.equal((await read()).status, 404)
  const initial = { version: 1, complete: true, revision: 'a'.repeat(64), entries: [
    { id: 'one', title: '', date: '2026-12-01', parts: [{ text: 'public' }] },
  ] }
  const deliver = (value, version) => send('say', value, version, { env, transport })
  assert.equal((await deliver(initial, 100)).ok, true)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 86400000)
  const response = await read()
  assert.equal(response.headers.get('x-edge-kv'), 'published')
  assert.deepEqual(await response.json(), initial)
  const empty = { ...initial, entries: [], revision: 'b'.repeat(64) }
  assert.equal((await deliver(empty, 101)).ok, true)
  assert.equal((await deliver(initial, 100)).status, 409)
  assert.deepEqual(await (await read()).json(), empty)
  env.MAINLAND_PUBLICATION_DISABLED = '1'
  assert.equal((await read()).status, 404)
  delete env.MAINLAND_PUBLICATION_DISABLED
  assert.deepEqual(await (await read()).json(), empty)
  assert.equal(invalidations, 2)
  assert.equal(origin, 0)
})
