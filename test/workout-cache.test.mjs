import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

function load(file, env, dependencies) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports', 'require', 'process', outputText)(exports, name => dependencies[name], { env })
  return exports
}

for (const [resource, expected] of [
  ['workouts', 'public, max-age=0, s-maxage=30'],
  ['routes', 'public, max-age=60, s-maxage=300'],
]) {
  test(resource + ' caches only successful mainland responses with the new TTLs', async () => {
    const env = { EDGEONE_MAINLAND_PAGE_CACHE: '1' }
    const { workoutSnapshotResponse } = load('lib/workouts.ts', env, {
      '@/lib/edgeone-kv': { EDGE_KV_KEYS: {} },
      '@/lib/workouts-schema': {},
    })
    let result = { ok: true, data: {} }
    const path = '/api/workouts/' + resource + '.json'
    const { GET } = load('app' + path + '/route.ts', env, {
      '@/lib/workouts': { workoutSnapshotResponse, getWorkoutsData: () => result, getWorkoutRoutes: () => result },
    })
    const request = (host = 'guanyan.me') => GET(new Request('https://' + host + path, { headers: { host } }))
    const original = 'public, max-age=30, s-maxage=60'
    assert.equal((await request()).headers.get('cache-control'), expected)
    for (const host of ['blog.guanyan.me', 'preview.example']) {
      assert.equal((await request(host)).headers.get('cache-control'), original)
    }
    env.BLOG_WORKERS_BUILD = '1'
    assert.equal((await request()).headers.get('cache-control'), original)
    delete env.BLOG_WORKERS_BUILD
    env.EDGEONE_MAINLAND_PAGE_CACHE = '0'
    assert.equal((await request()).headers.get('cache-control'), original)
    env.EDGEONE_MAINLAND_PAGE_CACHE = '1'
    for (const status of [502, 503, 504]) {
      result = { ok: false, status, error: 'unavailable' }
      const response = await request()
      assert.equal(response.status, status)
      assert.equal(response.headers.get('cache-control'), 'no-store')
    }
  })
}
