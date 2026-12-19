import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const source = fs.readFileSync(new URL('../edge-functions/kv-content/[[default]].js', import.meta.url), 'utf8')
const { default: onRequest } = await import(`data:text/javascript,${encodeURIComponent(source)}`)

function makeKV(record) {
  return {
    record,
    gets: 0,
    puts: [],
    async get() { this.gets++; return this.record },
    async put(key, value) { this.puts.push({ key, value }); this.record = value },
  }
}
function context({ name = 'workouts', method = 'GET', kv, waitUntil, host = 'blog.guanyan.me', env = {} } = {}) {
  return {
    request: new Request(`https://${host}/edge/${name}`, { method, headers: method === 'POST' ? { authorization: 'Bearer secret' } : {} }),
    env: { MY_BLOG_KV: kv, EDGE_KV_REFRESH_SECRET: 'secret', ...env },
    ...(waitUntil ? { waitUntil } : {}),
  }
}
function record(body, age = 0) { return JSON.stringify({ fetchedAt: Date.now() - age, body: JSON.stringify(body) }) }

test('EdgeOne KV proxy is independent and bounded', () => {
  assert.match(source, /MY_BLOG_KV/)
  assert.match(source, /waitUntil/)
  assert.match(source, /byteLength/)
  assert.match(source, /kv\.get\(route\.key\)/)
  assert.match(source, /kv\.put\([^,]+, stored\)/)
  assert.match(source, /not_found.*404/s)
})

test('camel-case workout route proxy names are accepted', () => {
  const edgeKVSource = fs.readFileSync(new URL('../lib/edgeone-kv.ts', import.meta.url), 'utf8')
  assert.match(edgeKVSource, /\[A-Za-z0-9-\]\+/)
})

test('other hosts retain KV reads without early refresh', async () => {
  const waits = []
  const response = await onRequest(context({ kv: makeKV(record({ ok: true }, 290000)), host: 'guanyan.me', waitUntil: t => waits.push(t) }))
  assert.equal(response.status, 200)
  assert.equal(waits.length, 0)
})
test('fresh records refresh in the last 30 seconds and coalesce', async () => {
  const kv = makeKV(record({ version: 1 }, 4 * 60 * 1000 + 45 * 1000))
  const pending = []
  const oldFetch = globalThis.fetch
  globalThis.fetch = async () => { pending.push(true); return Response.json({ version: 2 }) }
  try {
    const waits = []
    const [one, two] = await Promise.all([
      onRequest(context({ kv, waitUntil: (task) => waits.push(task) })),
      onRequest(context({ kv, waitUntil: (task) => waits.push(task) })),
    ])
    assert.equal(one.headers.get('X-Edge-KV'), 'hit')
    assert.equal(two.headers.get('X-Edge-KV'), 'hit')
    assert.equal(pending.length, 1)
    assert.equal(waits.length, 1)
    await Promise.all(waits)
    assert.equal(kv.puts.length, 1)
  } finally { globalThis.fetch = oldFetch }
})
test('posts and say never serve expired records, while other routes allow 30s stale', async () => {
  const oldFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls++; return Response.json({ fresh: true }) }
  try {
    const posts = makeKV(record({ withdrawn: true }, FRESH_MS + 1))
    const postResponse = await onRequest(context({ name: 'posts', kv: posts, waitUntil: () => {} }))
    assert.equal(postResponse.headers.get('X-Edge-KV'), 'miss')
    const stale = makeKV(record({ fresh: false }, FRESH_MS + 1))
    const waits = []
    const staleResponse = await onRequest(context({ kv: stale, waitUntil: (task) => waits.push(task) }))
    assert.equal(staleResponse.headers.get('X-Edge-KV'), 'stale')
    assert.equal(calls, 2)
    await Promise.all(waits)
  } finally { globalThis.fetch = oldFetch }
})
test('a background refresh cannot overwrite a later POST refresh', async () => {
  const kv = makeKV(record({ version: 1 }, 4 * 60 * 1000 + 45 * 1000))
  const oldFetch = globalThis.fetch
  let resolveBackground
  let fetches = 0
  globalThis.fetch = async () => {
    fetches++
    return fetches === 1
      ? new Promise((resolve) => { resolveBackground = () => resolve(Response.json({ version: 2 })) })
      : Response.json({ version: 3 })
  }
  try {
    const waits = []
    await onRequest(context({ kv, waitUntil: (task) => waits.push(task) }))
    const post = await onRequest(context({ method: 'POST', kv }))
    assert.equal(post.status, 200)
    resolveBackground()
    await Promise.all(waits)
    assert.deepEqual(JSON.parse(JSON.parse(kv.record).body), { version: 3 })
  } finally { globalThis.fetch = oldFetch }
})
test('KV rejects oversized announced and streamed bodies, then retries split UTF-8 normally', async t => {
  const kv = makeKV(null)
  let cancelled = 0
  const limit = 1024 * 1024
  const bytes = new TextEncoder().encode('{"title":"首页"}')
  const inputs = [
    new Response(new ReadableStream({ cancel() { cancelled++ } }), { headers: { 'content-length': String(limit + 1) } }),
    new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(limit)); controller.enqueue(new Uint8Array(1)) },
      cancel() { cancelled++ },
    })),
    new Response(new ReadableStream({
      start(controller) { controller.enqueue(bytes.slice(0, 11)); controller.enqueue(bytes.slice(11)); controller.close() },
    })),
  ]
  t.mock.method(globalThis, 'fetch', async () => inputs.shift())
  for (let i = 0; i < 2; i++) {
    assert.equal((await onRequest(context({ kv }))).status, 502)
    assert.equal(kv.puts.length, 0)
  }
  assert.equal(cancelled, 2)
  assert.deepEqual(await (await onRequest(context({ kv }))).json(), { title: '首页' })
  assert.equal(kv.puts.length, 1)
})

const FRESH_MS = 5 * 60 * 1000
test('all SSR readers retain optional proxy and existing fallback', () => {
  for (const file of ['posts.ts', 'say.ts', 'workouts.ts', 'shelf.ts']) {
    const text = fs.readFileSync(new URL(`../lib/${file}`, import.meta.url), 'utf8')
    assert.match(text, /fetchEdgeKVProxy/)
    assert.match(text, /fetchUpstream/)
  }
})
