import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import * as contract from '../lib/say-contract.mjs'
import * as thumbs from '../lib/thumbs.mjs'

const origin = 'https://say.215320.xyz'
const hash = 'a'.repeat(64)
const image = new Uint8Array([1, 2, 3, 4])
const webp = new Uint8Array([5, 6, 7])

function compile(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 })
  const exports = {}
  new Function('exports', 'require', code)(exports, module => dependencies[module])
  return exports
}

function createRoute(fetchUpstream, configuredOrigin = origin) {
  const media = compile('../lib/publication-media.ts', { '@/lib/fetch-upstream': { fetchUpstream } })
  const { GET } = compile('../app/say/media/[hash]/route.ts', {
    '@/lib/say': { DEFAULT_SAY_ORIGIN: origin, getSayOrigin: () => configuredOrigin },
    '@/lib/say-contract.mjs': contract,
    '@/lib/publication-media': media,
    '@/lib/thumbs.mjs': thumbs,
  })
  return (query = '', digest = hash) => GET(new Request(`https://example.org/say/media/${digest}${query}`), {
    params: Promise.resolve({ hash: digest }),
  })
}

function response(bytes, type = 'image/jpeg') {
  return new Response(bytes, { headers: { 'Content-Type': type, 'Content-Length': String(bytes.length) } })
}

test('a same-origin preview reads bounded WebP while the lightbox URL returns the original', async () => {
  const calls = []
  const request = createRoute((url, options) => {
    calls.push([url, options])
    return url.origin === origin ? response(image) : response(webp, 'image/webp')
  })
  const preview = await request('?w=640')
  assert.equal(preview.headers.get('content-type'), 'image/webp')
  assert.equal(preview.headers.get('cache-control'), 'no-store')
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), webp)
  assert.equal(calls[0][0].href, `${origin}/v1/media/${hash}`)
  assert.match(calls[1][0].pathname, /\/width=640,format=webp,/)
  assert.equal(calls[1][1].headers.get('accept'), 'image/webp')
  assert.equal(calls[1][1].redirect, 'error')
  assert.deepEqual(new Uint8Array(await (await request()).arrayBuffer()), image)
  assert.equal(calls.length, 3)
})

test('withdrawn images cannot use old CDN variants and a broken preview falls back', async () => {
  let calls = 0
  const withdrawn = createRoute(() => { calls++; return new Response(null, { status: 404 }) })
  assert.equal((await withdrawn('?w=320')).status, 404)
  assert.equal((await withdrawn('?w=320', 'invalid')).status, 404)
  assert.equal(calls, 1)

  const fallback = createRoute(url => {
    if (url.origin === origin) return response(image)
    const broken = new ReadableStream({ pull(controller) { controller.error(new Error('incomplete preview')) } })
    return new Response(broken, { headers: { 'Content-Type': 'image/webp' } })
  })
  const r = await fallback('?w=320')
  assert.equal(r.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), image)
})

test('unsupported widths, local origins and animated GIFs use their existing original', async () => {
  for (const [query, configured, type] of [['?w=9999', origin, 'image/jpeg'], ['?w=640', 'http://localhost', 'image/jpeg'], ['?w=640', origin, 'image/gif']]) {
    let calls = 0
    const request = createRoute(() => { calls++; return response(image, type) }, configured)
    const r = await request(query)
    assert.equal(r.headers.get('content-type'), type)
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()), image)
    assert.equal(calls, 1)
  }
})
