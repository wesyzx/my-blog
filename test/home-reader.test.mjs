import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { importTypeScript } from './helpers/import-typescript.mjs'

const { homeReader } = await importTypeScript(new URL('../lib/home-reader.ts', import.meta.url))

test('home shares only ordinary reads within one scope and expires from load start', async t => {
  const original = process.env
  process.env = { ...original, EDGEONE_INTERNATIONAL_HOME_CACHE: '1' }
  t.after(() => { process.env = original })
  let now = 100
  t.mock.method(Date, 'now', () => now)
  let calls = 0
  const read = homeReader(async fresh => [fresh, ++calls], () => true)
  const first = read(false, true)
  const second = read(false, true)
  const other = read()
  const retries = [read(true, true), read(true, true)]
  now += 1000
  assert.deepEqual(await Promise.all([first, second, other, ...retries]),
    [[false, 1], [false, 1], [false, 2], [true, 3], [true, 4]])
  await read(true, true)
  assert.equal(await read(false, true), await first)
  assert.equal(await read(), await other)
  now += 14000
  assert.deepEqual(await read(false, true), [false, 6])
  delete process.env.EDGEONE_INTERNATIONAL_HOME_CACHE
  await Promise.all([read(), read()])
  assert.equal(calls, 8)
})

test('invalid and rejected reads release waiters and an empty published list is cacheable', async () => {
  let calls = 0
  const read = homeReader(async () => {
    if (++calls === 1) return null
    if (calls === 2) throw Error('offline')
    return []
  }, value => value !== null)
  const pair = () => [read(false, true), read(false, true)]
  assert.deepEqual(await Promise.all(pair()), [null, null])
  await Promise.all(pair().map(task => assert.rejects(task, /offline/)))
  assert.deepEqual(await read(false, true), [])
  await read(false, true)
  assert.equal(calls, 3)
})

// Run the server readers with local dependencies and no Next runtime.
function serverModule(name, dependencies, globals = {}) {
  const source = readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports', 'require', ...Object.keys(globals), outputText)(
    exports, id => dependencies[id], ...Object.values(globals))
  return exports
}

test('KV timeout leaves workouts origin usable and fresh reads never replace ordinary data', async () => {
  const budgets = []
  const signals = { timeout(ms) {
    budgets.push(ms)
    return ms === 5000 ? new AbortController().signal : AbortSignal.abort()
  }, any: AbortSignal.any }
  const kv = serverModule('edgeone-kv', {}, {
    process: { env: { EDGE_KV_PROXY_URL: 'https://example.org/' } },
    AbortSignal: signals,
    fetch: async (_, { signal }) => { signal.throwIfAborted() },
  })
  let calls = 0
  let aborted
  const { getWorkoutsData } = serverModule('workouts', {
    '@/lib/edgeone-kv': kv,
    '@/lib/workouts-schema': { normalizeWorkoutsData: value => value },
    '@/lib/fetch-upstream': { fetchUpstream: async (_, { signal }) => {
      aborted = signal.aborted
      return Response.json({ version: ++calls })
    } },
  }, { AbortSignal: signals, process: { env: {} } })
  const normal = await getWorkoutsData()
  assert.deepEqual(budgets, [5000, 1500])
  assert.equal(aborted, false)
  assert.deepEqual(normal, { ok: true, data: { version: 1 } })
  await Promise.all([getWorkoutsData(true), getWorkoutsData(true)])
  assert.equal(await getWorkoutsData(), normal)
  assert.equal(calls, 3)
})

test('apex gallery shares ordinary requests while retries stay independent', async () => {
  let calls = 0
  const { getAllGalleryItemsWithStatus: read } = serverModule('gallery', {
    react: { cache: fn => fn },
    './data-bundle': { bundleData: { gallery: [], galleryLive: { managedIds: [] } } },
    '@/lib/fetch-upstream': {
      galleryManifestUrls: () => ['https://example.org/'],
      fetchUpstream: async () => Response.json([++calls]),
    },
    './read-limited.mjs': { readLimited: async response => new Uint8Array(await response.arrayBuffer()) },
    './gallery-live.mjs': { liveGallery: (_, __, items) => items },
  }, { process: { env: {} } })
  const results = await Promise.all([false, true, true, false].map(fresh => read(fresh, true)))
  assert.deepEqual(results.map(result => result.items), [[1], [2], [3], [1]])
  assert.equal(await read(false, true), results[0])
  assert.equal(calls, 3)
})
