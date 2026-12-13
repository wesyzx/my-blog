import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const root = new URL('../', import.meta.url)
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8')
const proxySource = read('proxy.ts')
const configSource = read('next.config.ts')
const vinextSource = read('scripts/build-vinext.mjs')

test('proxy isolates international anonymous HTML and preserves dynamic bypasses', () => {
  assert.match(proxySource, /headers\.get\('host'\) !== 'blog\.guanyan\.me'/)
  assert.match(proxySource, /target\.pathname = '\/home-public'/)
  for (const header of ['cookie', 'authorization', 'rsc', 'next-router-prefetch', 'next-action']) {
    assert.match(proxySource, new RegExp(`['"]${header}['"]`))
  }
  assert.match(proxySource, /request\.method !== 'GET'/)
  assert.match(proxySource, /nextUrl\.search/)
  assert.match(proxySource, /EDGEONE_INTERNATIONAL_HOME_CACHE === '1'/)
})

test('matcher and cache headers are destination-scoped', () => {
  assert.match(proxySource, /source:\s*['"]\/['"]/) 
  assert.doesNotMatch(configSource, /source:\s*['"]\/['"][\s\S]*Cache-Control/)
  assert.match(configSource, /source:\s*['"]\/home-public['"]/) 
  assert.match(configSource, /s-maxage=15/) 
})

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
  assert.match(home, /fresh \|\| \(!apexCache && process\.env\.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1'\)/)
  assert.match(home, /homePosts\(fresh, apexCache\).*homeSay\(fresh, apexCache\).*getAllGalleryItemsWithStatus\(fresh, apexCache\).*homeShelf\(fresh, apexCache\).*homeWorkouts\(fresh, apexCache\)/s)
  assert.match(home, /postsOk/)
  assert.match(home, /galleryResult\.ok/)
  assert.match(home, /shelfOk/)
  assert.match(home, /home-degraded/)
  assert.match(home, /home_retry=1/)
  assert.match(home, /posts && posts\.length > 0/)
  assert.match(home, /!recentSay\.length/)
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
