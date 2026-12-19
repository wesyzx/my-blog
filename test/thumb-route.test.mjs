import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import * as thumbs from '../lib/thumbs.mjs'

const source = readFileSync(new URL('../app/thumbs/[...key]/route.ts', import.meta.url), 'utf8')
const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 })
const digest = 'a'.repeat(64)
const context = { params: Promise.resolve({ key: ['640', 'say', digest + '.webp'] }) }
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64')

function route(store, fetch, after, international = '1') {
  const modules = {
    '@/lib/thumbs.mjs': thumbs,
    '@edgeone/pages-blob': { getStore: () => store },
    'next/server': { after },
  }
  const exports = {}
  new Function('require', 'exports', 'process', 'fetch', code)(
    name => modules[name], exports, { env: { THUMBS_TOKEN: 'test', EDGEONE_INTERNATIONAL_HOME_CACHE: international } }, fetch,
  )
  return exports
}

test('concurrent misses share one fill, failed fill releases key and bodies are independent', async () => {
  let gets = 0, fills = 0, writes = 0
  const jobs = []
  const { GET } = route({
    async get() { gets++; return null },
    async set() { writes++ },
  }, async () => {
    if (++fills === 1) throw Error('offline')
    return new Response(webp, { headers: { 'Content-Type': 'image/webp' } })
  }, job => jobs.push(job))
  const pair = () => Promise.all([GET(null, context), GET(null, context)])
  for (const response of await pair()) assert.equal(response.headers.get('location'), thumbs.thumbSourceUrl('640/say/' + digest + '.webp'))
  for (const response of await pair()) assert.deepEqual(Buffer.from(await response.arrayBuffer()), webp)
  await Promise.all(jobs.map(job => job()))
  assert.deepEqual([gets, fills, writes], [2, 2, 1])
})

function upload(body, token = 'test') {
  return new Request('https://example.org', { method: 'PUT', body, duplex: 'half', headers: { authorization: 'Bearer ' + token } })
}

test('PUT authenticates before reading, cancels overflow, checks pixels and keeps valid bytes', async () => {
  const writes = []
  const { PUT } = route({ async set(key, bytes) { writes.push(Buffer.from(bytes)) } })
  const denied = upload(webp, 'wrong')
  assert.equal((await PUT(denied, context)).status, 401)
  assert.equal(denied.bodyUsed, false)
  let cancelled = false
  const stream = new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(thumbs.THUMB_MAX_BYTES)); c.enqueue(webp) },
    cancel() { cancelled = true },
  })
  assert.equal((await PUT(upload(stream), context)).status, 413)
  assert.ok(cancelled && !stream.locked)
  const huge = Buffer.from(webp)
  huge.fill(255, 26, 30)
  assert.equal((await PUT(upload(huge), context)).status, 400)
  assert.equal((await PUT(upload(webp), context)).status, 200)
  assert.deepEqual(writes, [webp])
})

test('stalled upload and delete time out and release reader', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const api = route({ delete: () => new Promise(() => {}) })
  const stream = new ReadableStream()
  const request = upload(stream)
  const results = [api.PUT(request, context), api.DELETE(request, context)]
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(15001)
  assert.deepEqual((await Promise.all(results)).map(r => r.status), [408, 504])
  assert.equal(stream.locked, false)
})

test('domestic Blob timeout falls back without fetching and next GET retries', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0, fetches = 0
  const { GET } = route({
    async get() { return ++calls === 1 ? new Promise(() => {}) : new Blob([webp]) },
  }, () => { fetches++ }, undefined, '0')
  const pending = GET(null, context)
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(2501)
  assert.equal((await pending).status, 302)
  const hit = await GET(null, context)
  assert.equal(hit.headers.get('x-thumb'), 'blob')
  assert.deepEqual(Buffer.from(await hit.arrayBuffer()), webp)
  assert.equal(fetches, 0)
})
