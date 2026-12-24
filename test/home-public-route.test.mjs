import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const root = new URL('../', import.meta.url)
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8')
const vinextSource = read('scripts/build-vinext.mjs')
import { createRequire } from 'node:module'
import ts from 'typescript'
import { AsyncLocalStorage } from 'node:async_hooks'

const require = createRequire(import.meta.url)
globalThis.AsyncLocalStorage ??= AsyncLocalStorage
const { NextRequest } = require('next/server')
const testing = require('next/experimental/testing/server')
const matches = testing.unstable_doesProxyMatch ?? testing.unstable_doesMiddlewareMatch
const { outputText } = ts.transpileModule(read('proxy.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
})
const env = {}
const exported = {}
new Function('exports', 'require', 'process', outputText)(exported, require, { env })
const { config, proxy } = exported

function probe(host, path = '/', extra = {}, method = 'GET') {
  const url = 'https://' + host + path
  const headers = { host, accept: 'text/html,application/xhtml+xml', ...extra }
  const request = new NextRequest(url, { headers, method })
  // The Next test helper rebuilds Cookie from its separate cookies argument.
  const cookies = headers.cookie ? { session: headers.cookie } : {}
  return { matched: matches({ config, url, headers, cookies }), response: proxy(request) }
}
function bypass({ response }) {
  assert.equal(response.headers.get('x-middleware-next'), '1')
  for (const key of ['x-middleware-rewrite', 'eo-cdn-cache-control', 'cache-control', 'x-blog-route']) {
    assert.equal(response.headers.get(key), null, key)
  }
}

for (const [host, flag, directive] of [
  ['guanyan.me', 'EDGEONE_MAINLAND_PAGE_CACHE', 'public, s-maxage=60, stale-while-revalidate=60, durable'],
  ['blog.guanyan.me', 'EDGEONE_INTERNATIONAL_HOME_CACHE', 'public, s-maxage=15, must-revalidate, durable'],
]) {
  test(host + ' rewrites only anonymous homepage HTML when explicitly enabled', t => {
    t.after(() => { delete env[flag]; delete env.BLOG_WORKERS_BUILD })
    bypass(probe(host))
    env[flag] = '1'
    const { matched, response } = probe(host)
    assert.equal(matched, true)
    assert.equal(response.headers.get('x-middleware-rewrite'), 'https://' + host + '/home-public')
    assert.equal(response.headers.get('x-blog-route'), 'home-isr')
    assert.equal(response.headers.get('eo-cdn-cache-control'), directive)
    bypass(probe(host === 'guanyan.me' ? 'blog.guanyan.me' : 'guanyan.me'))
    bypass(probe('preview.example'))
    for (const path of ['/home-public', '/posts', '/posts/one', '/posts/media/hash', '/say/id', '/say/media/hash',
      '/gallery/album', '/archive', '/workouts', '/media', '/shelf', '/api/revalidate', '/thumbs/x', '/admin']) {
      const result = probe(host, path)
      assert.equal(result.matched, false, path)
      bypass(result)
    }
    for (const path of ['/?home_retry=1', '/?_rsc=id', '/?page=2']) bypass(probe(host, path))
    for (const key of ['cookie', 'authorization', 'rsc', 'next-action', 'next-url', 'next-router-prefetch',
      'next-router-state-tree', 'next-router-segment-prefetch', 'purpose', 'sec-purpose', 'range']) {
      const result = probe(host, '/', { [key]: '1' })
      assert.equal(result.matched, false, key)
      bypass(result)
    }
    for (const accept of ['*/*', 'text/htmlx', 'text/html;q=0', 'application/json', 'text/x-component']) bypass(probe(host, '/', { accept }))
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) bypass(probe(host, '/', {}, method))
    bypass(probe(host, '/', { 'cache-control': 'no-store' }))
    env.BLOG_WORKERS_BUILD = '1'
    bypass(probe(host))
  })
}

test('home-public is a 60 second static route and vinext excludes only that route', () => {
  const page = read('app/home-public/page.tsx')
  assert.match(page, /dynamic\s*=\s*['"]force-static['"]/) 
  assert.match(page, /revalidate\s*=\s*60/) 
  assert.match(page, /BLOG_WORKERS_BUILD/) 
  assert.match(page, /<HomePage\s+fresh\s*\/>/) 
  assert.match(vinextSource, /join\('app', 'home-public'\)/)
  assert.doesNotMatch(vinextSource, /join\('app', 'food'\)/)
})

test('fresh ISR reads bypass only KV and preserve safe empty/error rendering', () => {
  const home = read('components/HomePage.tsx')
  const root = read('app/page.tsx')
  assert.match(root, /headers\(\)\)\.get\('host'\) !== 'guanyan\.me'\) return <HomePage \/>/)
  assert.match(root, /<HomePage apexCache fresh=\{home_retry === '1'\} \/>/)
  assert.match(read('lib/home-reader.ts'), /fresh \|\| \(!apexCache && process\.env\.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1'\)/)
  assert.match(home, /homePosts\(fresh, apexCache\).*homeSay\(fresh, apexCache\).*getAllGalleryItemsWithStatus\(fresh, apexCache\).*homeShelf\(fresh, apexCache\).*homeWorkouts\(fresh, apexCache\)/s)
  assert.match(home, /postsOk/)
  assert.match(home, /galleryResult\.ok/)
  assert.match(home, /shelfOk/)
  assert.match(home, /home-degraded/)
  assert.match(home, /home_retry=1/)
  assert.match(home, /posts && posts\.length > 0/)
  assert.match(home, /!featuredSay && <p[^>]*>暂时还没有公开说说。/)
  assert.match(home, /workouts\.ok \? workouts\.data\.activities : \[\]/)
  for (const file of ['lib/posts.ts', 'lib/say.ts', 'lib/shelf.ts', 'lib/workouts.ts', 'lib/gallery.ts']) {
    assert.match(read(file), /fresh/)
  }
})

test('revalidation API is protected and targets the ISR path', () => {
  const route = read('app/api/revalidate/route.ts')
  assert.match(route, /authorization/) 
  assert.match(route, /HOME_PATH\s*=\s*['"]\/home-public['"]/) 
  assert.match(route, /revalidatePath\(HOME_PATH\)/) 
  assert.match(route, /status = 401|status: 401|unauthorized/) 
  assert.match(route, /Cache-Control['"].*no-store|no-store/) 
})
