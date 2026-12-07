// Run once the production Next build exists.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import worker from '../cloudflare/posts/worker.mjs'
import { assertStreamedList } from './helpers/assert-streamed-list.mjs'
import { memoryBucket, png, sha256, snapshotOf } from './helpers/say-r2.mjs'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

test('all six post surfaces and attachments update without rebuilding the Next site', { timeout: 40_000 }, async (t) => {
  const secret = crypto.randomUUID()
  const env = { POSTS_BUCKET: memoryBucket(), POSTS_PUBLISH_TOKEN: secret }
  const build = await readFile('.next/BUILD_ID', 'utf8')
  let unavailable = false
  let snapshotGate
  const api = createServer(async (request, response) => {
    if (unavailable) return response.writeHead(503).end()
    if (request.url === '/v1/snapshot' && snapshotGate) await snapshotGate
    const result = await worker.fetch(new Request(new URL(request.url, 'http://localhost')), env)
    response.writeHead(result.status, Object.fromEntries(result.headers))
    if (result.body) Readable.fromWeb(result.body).pipe(response)
    else response.end()
  })
  const origin = `http://127.0.0.1:${await listen(api)}`
  t.after(() => new Promise((resolve) => api.close(resolve)))
  const probe = createServer()
  const port = await listen(probe)
  await new Promise((resolve) => probe.close(resolve))
  const site = `http://127.0.0.1:${port}`
  const next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    env: { ...process.env, POSTS_API_URL: origin, SAY_API_URL: origin, GALLERY_LIVE_READ: '0' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  next.stdout.on('data', (chunk) => { output += chunk })
  next.stderr.on('data', (chunk) => { output += chunk })
  t.after(() => next.kill())

  const read = async (path) => {
    const response = await fetch(site + path, { redirect: 'manual', signal: AbortSignal.timeout(5_000) })
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.text() }
  }
  let ready = false
  for (let attempt = 0; attempt < 40 && next.exitCode === null; attempt++) {
    try { ready = (await read('/posts')).status === 200 } catch {}
    if (ready) break
    await delay(150)
  }
  assert.ok(ready, output)
  assert.match((await read('/posts')).body, /暂时无法加载博文/)
  assert.equal((await read('/rss.xml')).status, 503)
  assert.equal((await read('/sitemap.xml')).status, 503)

  const hash = sha256(png)
  const media = `/posts/media/${hash}`
  const put = (path, body, precondition) => worker.fetch(new Request(origin + path, {
    method: 'PUT', body, headers: { Authorization: `Bearer ${secret}`, ...precondition },
  }), env)
  assert.equal((await put(`/v1/media/${hash}`, png)).status, 200)
  assert.equal((await read(media)).status, 404)

  const article = {
    slug: '旧文章', title: '验收首次发布', date: '2099-01-01', category: '验证', tags: ['测试'],
    excerpt: '发布摘要', cover: media, published: true,
    content: [
      '## 首次图文内容', '', `![验收附件](${media})`, '',
      '<script>globalThis.postExecuted = true</script>', '',
      '<img src=x onerror=alert(1)>', '', '{process.env.PRIVATE_VALUE}', '',
      '[unsafe](javascript:alert(1))',
    ].join('\n'),
    media: [hash],
  }
  const first = snapshotOf([article])
  const commit = async (snapshot, previous) => {
    const result = await put('/v1/snapshot', JSON.stringify(snapshot),
      previous ? { 'If-Match': `"${previous.revision}"` } : { 'If-None-Match': '*' })
    assert.equal(result.status, 200, await result.text())
  }
  await commit(first)
  const detail = `/posts/${encodeURIComponent(article.slug)}`
  let releaseSnapshot
  snapshotGate = new Promise((resolve) => { releaseSnapshot = resolve })
  const controller = new AbortController()
  try {
    const home = await fetch(site, {
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/140.0 Safari/537.36' },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2_500)]),
    })
    assert.equal(home.status, 200)
    const reader = home.body.getReader()
    const decoder = new TextDecoder()
    let shell = ''
    while (!shell.includes('正在加载最近动态…')) {
      const { value, done } = await reader.read()
      assert.equal(done, false, 'home closed before sending its loading state')
      shell += decoder.decode(value, { stream: true })
    }
    assert.doesNotMatch(shell, /RECENT NOTES|最近更新/)
    assert.ok(!shell.includes(detail))
    releaseSnapshot()
    let html = shell
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      html += decoder.decode(chunk.value, { stream: true })
    }
    const heatmapHeading = html.match(/<h1 id="archive-activity-title"[^>]*>年度轨迹<\/h1>/)
    assert.ok(heatmapHeading, 'the annual activity is the home heading')
    const streamStart = html.indexOf('<div class="home-stream home-stream--recent">')
    assert.ok(streamStart > heatmapHeading.index, 'the annual activity precedes the content stream')
    assert.ok(html.slice(streamStart).includes(`href="${detail}"`), 'the published article arrives in the home stream')
    assert.doesNotMatch(html, /RECENT NOTES|最近更新|走向轨道之外。/)
  } finally {
    snapshotGate = undefined
    releaseSnapshot()
    controller.abort()
  }
  let releaseList
  snapshotGate = new Promise((resolve) => { releaseList = resolve })
  const filtered = await assertStreamedList({
    url: site + '/posts?category=' + encodeURIComponent(article.category) + '&page=99',
    title: '博文', loading: '正在加载博文…', content: detail, release: releaseList,
  })
  snapshotGate = undefined
  assert.ok(/<a[^>]+aria-current="page"[^>]*>验证<\/a>/.test(filtered), 'expected active category in streamed HTML')
  assert.doesNotMatch(filtered, /aria-label="文章分页"/)
  const surfaces = ['/', '/posts?category=' + encodeURIComponent(article.category), detail, '/rss.xml', '/sitemap.xml', '/archive']
  const pages = await Promise.all(surfaces.map(read))
  for (const [index, page] of pages.entries()) {
    assert.equal(page.status, 200, surfaces[index])
    const cachePolicy = surfaces[index] === '/sitemap.xml' ? /no-store|max-age=0, must-revalidate/ : /no-store/
    assert.match(page.cache, cachePolicy, surfaces[index])
    assert.ok(page.body.includes(detail), surfaces[index])
    if (surfaces[index] !== '/sitemap.xml') assert.match(page.body, /验收首次发布/, surfaces[index])
  }
  const articlePage = pages[2].body
  assert.match(articlePage, /<h2>首次图文内容<\/h2>/)
  assert.ok(articlePage.includes(`src="${media}"`))
  assert.doesNotMatch(articlePage, /<script>globalThis\.postExecuted|<img src=x onerror|href="javascript:/i)
  assert.match(articlePage, /\{process\.env\.PRIVATE_VALUE\}/)
  assert.ok(pages[3].body.includes(`https://guanyan.me${media}`))
  assert.doesNotMatch(pages[3].body, /<script|<img src=x onerror|href="javascript:/i)
  const attachment = await fetch(site + media)
  assert.match(attachment.headers.get('cache-control'), /no-store/)
  assert.equal(attachment.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await attachment.arrayBuffer()), png)

  const edited = snapshotOf([{ ...article, title: '验收编辑之后', cover: '', media: [], content: '**编辑后的正文**' }])
  await commit(edited, first)
  const revised = await read(detail)
  assert.match(revised.body, /验收编辑之后/)
  assert.match(revised.body, /<strong>编辑后的正文<\/strong>/)
  assert.match((await read('/rss.xml')).body, /验收编辑之后/)
  assert.equal((await read(media)).status, 404)

  await commit(snapshotOf([]), edited)
  assert.equal((await read(detail)).status, 404)
  assert.match((await read('/posts')).body, /还没有博文/)
  for (const path of ['/', '/posts', '/rss.xml', '/sitemap.xml', '/archive']) {
    assert.ok(!(await read(path)).body.includes(detail), path)
  }
  assert.equal(await readFile('.next/BUILD_ID', 'utf8'), build)
  unavailable = true
  assert.equal((await read('/rss.xml')).status, 503)
  assert.equal((await read('/sitemap.xml')).status, 503)
  assert.match((await read('/posts')).body, /暂时无法加载博文/)
  assert.equal((await read('/')).status, 200)
})
