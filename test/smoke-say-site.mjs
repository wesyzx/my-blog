// Run after npm run build. This starts the production Next server and a loopback Worker fixture.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import worker from '../cloudflare/say/worker.mjs'
import { memoryBucket, png, sha256, snapshotOf } from './helpers/say-r2.mjs'
import { importTypeScript } from './helpers/import-typescript.mjs'

const { AUTHOR_NAME } = await importTypeScript(new URL('../lib/site-branding.ts', import.meta.url))

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

test('production say pages prioritize the body and isolate comments across live edits and withdrawal', { timeout: 30_000 }, async (t) => {
  const token = crypto.randomUUID()
  const env = { SAY_BUCKET: memoryBucket(), SAY_PUBLISH_TOKEN: token }
  const media = `/v1/media/${sha256(png)}`
  const siteMedia = `/say/media/${sha256(png)}`
  const mediaRequests = []
  let redirectHits = 0
  let mediaResponse
  let workerUnavailable = false
  let snapshotGate
  const api = createServer(async (request, response) => {
    if (request.url === '/v1/snapshot' && snapshotGate) await snapshotGate
    if (request.url === '/redirect-trap') {
      redirectHits++
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(png)
      return
    }
    if (request.url?.startsWith('/v1/media/')) {
      mediaRequests.push({ path: request.url, cookie: request.headers.cookie, authorization: request.headers.authorization })
      if (mediaResponse) {
        mediaResponse(response)
        return
      }
    }
    if (workerUnavailable) {
      response.writeHead(503).end()
      return
    }
    const result = await worker.fetch(new Request(new URL(request.url, 'http://localhost')), env)
    response.writeHead(result.status, Object.fromEntries(result.headers))
    if (result.body) Readable.fromWeb(result.body).pipe(response)
    else response.end()
  })
  const workerOrigin = `http://127.0.0.1:${await listen(api)}`
  t.after(() => new Promise((resolve) => api.close(resolve)))
  const probe = createServer()
  const port = await listen(probe)
  await new Promise((resolve) => probe.close(resolve))
  const blog = `http://127.0.0.1:${port}`
  const next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    env: { ...process.env, SAY_API_URL: workerOrigin }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  next.stdout.on('data', (chunk) => { output += chunk })
  next.stderr.on('data', (chunk) => { output += chunk })
  t.after(() => next.kill())
  const page = async (route) => {
    const response = await fetch(blog + route, { redirect: 'manual', signal: AbortSignal.timeout(5_000) })
    return { status: response.status, headers: response.headers, html: await response.text() }
  }
  let ready = false
  for (let attempt = 0; attempt < 40 && next.exitCode === null; attempt++) {
    try { ready = (await page('/say')).status === 200 } catch {}
    if (ready) break
    await delay(150)
  }
  assert.ok(ready, output)
  assert.equal((await page('/api/say/list')).status, 503)
  const put = (pathname, body, precondition) => worker.fetch(new Request(workerOrigin + pathname, {
    method: 'PUT', body, headers: { Authorization: `Bearer ${token}`, ...precondition },
  }), env)
  assert.equal((await put(media, png)).status, 200)
  const entry = {
    id: 'smoke-say', title: '测试说说', date: '2099-01-01',
    parts: [{ text: '初次发布 <em>纯文本</em>' }, { image: sha256(png), alt: '原图' }],
  }
  const imageOnly = {
    id: 'smoke-image', title: '', date: '2099-01-02',
    parts: [{ image: sha256(png), alt: '只有一张图' }],
  }
  const first = snapshotOf([imageOnly, entry])
  assert.equal((await put('/v1/snapshot', JSON.stringify(first), { 'If-None-Match': '*' })).status, 200)
  let releaseList
  snapshotGate = new Promise((resolve) => { releaseList = resolve })
  try {
    const shell = await page('/say')
    assert.match(shell.html, /<h1 class="page-title">说说<\/h1>/)
    assert.match(shell.html, /<div class="empty-state" role="status">正在加载<!-- -->说说<!-- -->…<\/div>/)
    assert.doesNotMatch(shell.html, /初次发布/)
  } finally {
    releaseList()
    snapshotGate = undefined
  }
  const data = await page('/api/say/list')
  assert.match(data.headers.get('cache-control'), /no-store/)
  assert.deepEqual(JSON.parse(data.html), { items: [imageOnly, entry], page: 1, totalPages: 1 })
  const home = await page('/')
  const textIndex = await page('/text/say')
  assert.match(textIndex.html, /href="\/say\/smoke-say"/)
  assert.match(textIndex.html, /初次发布/)
  assert.doesNotMatch(textIndex.html, /<em>纯文本<\/em>/)
  const detail = await page('/say/smoke-say')
  const imageDetail = await page('/say/smoke-image')
  for (const result of [home, detail]) {
    assert.equal(result.status, 200)
    assert.match(result.headers.get('cache-control'), /no-store/)
    assert.match(result.html, /初次发布/)
    assert.match(result.html, new RegExp(`src="${siteMedia}\\?w=(320|640)"`))
    assert.ok(!result.html.includes(workerOrigin))
    assert.doesNotMatch(result.html, /<em>纯文本<\/em>/)
  }
  assert.ok(detail.html.includes(`data-lightbox-src="${siteMedia}"`))
  assert.match(home.html, /href="\/say"/)
  assert.match(home.html, /href="\/say\/smoke-say"/)
  assert.match(home.html, /href="\/say\/smoke-image"/)
  assert.match(home.html, /初次发布/)
  assert.match(home.html, /只有一张图/)
  assert.match(home.html, /<time dateTime="2099-01-01">01\.01<\/time>/i)
  assert.doesNotMatch(home.html, /<footer class="say-meta">/)
  assert.doesNotMatch(home.html, /\/say-author-avatar\.jpg/)
  assert.doesNotMatch(home.html, /测试说说/)
  const detailArticle = detail.html.match(/<article class="say-item">([\s\S]*?)<\/article>/)?.[1]
  assert.ok(detailArticle)
  const layout = ['class="say-avatar"', `class="say-author-name">${AUTHOR_NAME}`, '<time class="say-date"', 'class="prose say-body"', 'class="say-actions"']
  let position = -1
  for (const part of layout) {
    const index = detailArticle.indexOf(part)
    assert.ok(index > position, `Expected ${part} in reading order`)
    position = index
  }
  assert.match(detailArticle, /<img(?=[^>]*width="36")(?=[^>]*height="36")(?=[^>]*class="say-avatar")(?=[^>]*src="\/say-author-avatar\.jpg")[^>]*>/)
  assert.match(detailArticle, /<time class="say-date" dateTime="2099-01-01">2099年1月1日<\/time><\/header>/i)
  assert.doesNotMatch(detailArticle, /<a\b[^>]*>\s*<time|src="\/author-avatar\.jpg"/i)
  assert.equal((await fetch(blog + '/say-author-avatar.jpg')).status, 200)
  assert.match(detailArticle, /href="#comments"/)
  assert.match(detail.html, /<h1 class="sr-only">说说<\/h1>/)
  assert.doesNotMatch(detail.html, /<h1[^>]*>测试说说/)
  assert.match(detail.html, /<title>测试说说 \| 轨道之外<\/title>/)
  assert.match(detail.html, /property="og:title" content="测试说说"/)
  assert.ok(detail.html.includes(`property="og:image" content="https://guanyan.me${siteMedia}"`))
  assert.ok(detail.html.includes(`name="twitter:image" content="https://guanyan.me${siteMedia}"`))
  assert.match(detail.html, /id="comments" class="comments-section say-comments"/)
  const commentKey = (html) => html.replaceAll('\\"', '"').match(/"pageKey":"([^"]+)"/)?.[1]
  assert.equal(commentKey(detail.html), '/say/smoke-say')
  assert.equal(commentKey(imageDetail.html), '/say/smoke-image')
  assert.match(imageDetail.html, /alt="只有一张图"/)
  assert.match(imageDetail.html, /2099年1月2日/)
  assert.equal(detail.html.match(/class="artalk-container"/g)?.length, 1)
  assert.equal((await page('/say/media/invalid')).status, 404)
  assert.equal((await page(`/say/media/${sha256(png)}%0A`)).status, 404)
  assert.deepEqual(mediaRequests, [])
  const picture = await fetch(blog + siteMedia + '?url=http://example.test/image.png', {
    headers: { Cookie: 'test=1', Authorization: 'Bearer fixture' },
  })
  assert.equal(picture.status, 200)
  assert.equal(picture.headers.get('content-type'), 'image/png')
  assert.equal(picture.headers.get('content-length'), String(png.length))
  assert.equal(picture.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), png)
  assert.deepEqual(mediaRequests, [{ path: media, cookie: undefined, authorization: undefined }])
  mediaResponse = (response) => response.writeHead(302, { Location: '/redirect-trap' }).end()
  const redirect = await page(siteMedia)
  assert.equal(redirect.status, 502)
  assert.equal(redirect.headers.get('location'), null)
  assert.equal(redirect.headers.get('cache-control'), 'no-store')
  assert.equal(redirectHits, 0)
  mediaResponse = (response) => response.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg/>')
  assert.equal((await page(siteMedia)).status, 502)
  mediaResponse = undefined
  assert.deepEqual(Buffer.from(await (await fetch(blog + siteMedia)).arrayBuffer()), png)
  const edited = snapshotOf([{ ...entry, title: '编辑后的标题', parts: [{ text: '立即可见的改动' }] }])
  assert.equal((await put('/v1/snapshot', JSON.stringify(edited), { 'If-Match': `"${first.revision}"` })).status, 200)
  const editedPage = await page('/say/smoke-say')
  assert.match(editedPage.html, /立即可见的改动/)
  assert.match((await page('/api/say/list')).html, /立即可见的改动/)
  assert.equal(commentKey(editedPage.html), commentKey(detail.html))
  const withdrawn = await page(siteMedia)
  assert.equal(withdrawn.status, 404)
  assert.equal(withdrawn.headers.get('cache-control'), 'no-store')
  const empty = snapshotOf([])
  assert.equal((await put('/v1/snapshot', JSON.stringify(empty), { 'If-Match': `"${edited.revision}"` })).status, 200)
  assert.deepEqual(JSON.parse((await page('/api/say/list')).html).items, [])
  assert.doesNotMatch((await page('/text/say')).html, /立即可见的改动/)
  assert.equal((await page('/say/smoke-say')).status, 404)
  assert.doesNotMatch((await page('/')).html, /立即可见的改动/)
  workerUnavailable = true
  assert.equal((await page('/api/say/list')).status, 503)
  assert.match((await page('/text/say')).html, /暂时无法加载记录/)
  assert.equal((await page('/')).status, 200)
})
