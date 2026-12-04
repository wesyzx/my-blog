// Run after a hybrid content production build.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { albumRevision } from '../lib/publication-revision.mjs'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

const testAlbum = {
  id: '00000000-1111-2222-3333-000000000000', slug: 'live-gallery-smoke', aliases: ['live-gallery-legacy'],
  title: '实时相册验收', date: '2099-01-01', category: '日常', images: [{ kind: 'image',
    src: 'https://img.215320.xyz/webp/blog/obsidian/2026/12/test.webp', width: 640, height: 480,
  }],
}
const hidden = { ...testAlbum, id: '736bcfe2-c9c9-4a9a-b313-fa9662fb6533', slug: 'should-remain-withdrawn', aliases: [] }
const detail = `/gallery/${testAlbum.slug}`

test('one build serves gallery publication and withdrawal from the live manifest', { timeout: 65_000 }, async (t) => {
  let albums = [testAlbum, hidden]
  let unreadable = false
  const manifest = createServer((_request, response) => {
    response.writeHead(unreadable ? 503 : 200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ albums, version: 1 }))
  })
  const manifestPort = await listen(manifest)
  t.after(() => new Promise((resolve) => manifest.close(resolve)))
  const portProbe = createServer()
  const port = await listen(portProbe)
  await new Promise((resolve) => portProbe.close(resolve))
  const site = `http://127.0.0.1:${port}`
  const next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    env: { ...process.env, POSTS_API_URL: '', SAY_API_URL: '', GALLERY_LIVE_READ: '1', GALLERY_LIVE_MANIFEST_URL: `http://127.0.0.1:${manifestPort}/manifest` },
    stdio: 'ignore',
  })
  t.after(() => next.kill())
  const get = async (suffix) => {
    const response = await fetch(site + suffix, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
    return [response.status, await response.text(), response.headers]
  }
  for (let attempt = 0; attempt < 35; attempt++) {
    try { await get('/about'); break } catch { await delay(150) }
  }
  const [shellStatus, shell] = await get('/gallery')
  assert.equal(shellStatus, 200)
  assert.match(shell, /<h1 class="page-title">相册<\/h1>/)
  assert.match(shell, /href="\/text\/gallery"/)
  assert.ok(!shell.includes(detail))
  const [apiStatus, apiBody, apiHeaders] = await get('/api/gallery/list')
  assert.equal(apiStatus, 200)
  assert.match(apiHeaders.get('cache-control'), /no-store/)
  const preview = JSON.parse(apiBody).items.find(({ slug }) => slug === testAlbum.slug)
  assert.equal(preview.title, testAlbum.title)
  assert.ok(!('content' in preview) && !('albumId' in preview))
  for (const route of ['/text/gallery', '/', '/archive', '/sitemap.xml']) {
    const [status, html] = await get(route)
    assert.equal(status, 200, route)
    assert.ok(html.includes(detail), route)
    assert.ok(!html.includes(hidden.slug), route)
  }
  const [status, html] = await get(detail)
  assert.equal(status, 200)
  assert.ok(html.includes(`data-gallery-revision="${await albumRevision(testAlbum)}"`))
  const [alias, , headers] = await get('/gallery/live-gallery-legacy')
  assert.equal(alias, 308)
  assert.equal(headers.get('Location'), detail)
  const edited = { ...testAlbum, title: '实时相册已编辑' }
  albums = [edited, hidden]
  await delay(15_100)
  const updated = JSON.parse((await get('/api/gallery/list'))[1]).items.find(({ slug }) => slug === testAlbum.slug)
  assert.equal(updated.title, edited.title)
  assert.match((await get('/text/gallery'))[1], /实时相册已编辑/)
  albums = [hidden]
  await delay(15_100)
  assert.doesNotMatch((await get('/api/gallery/list'))[1], /live-gallery-smoke/)
  for (const route of ['/text/gallery', '/', '/archive', '/sitemap.xml']) assert.ok(!(await get(route))[1].includes(detail), route)
  assert.equal((await get(detail))[0], 404)
  unreadable = true
  await delay(15_100)
  const [listStatus, list] = await get('/api/gallery/list')
  assert.equal(listStatus, 200)
  assert.ok(list.includes('welcome-to-the-world-4'))
  assert.ok(!list.includes(testAlbum.slug) && !list.includes(hidden.slug))
})
