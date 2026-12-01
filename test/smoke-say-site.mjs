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

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

test('production pages read publication, edits and withdrawal at request time', { timeout: 30_000 }, async (t) => {
  const token = crypto.randomUUID()
  const env = { SAY_BUCKET: memoryBucket(), SAY_PUBLISH_TOKEN: token }
  let workerUnavailable = false
  const api = createServer(async (request, response) => {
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
  assert.match((await page('/say')).html, /暂时无法加载说说/)
  const put = (pathname, body, precondition) => worker.fetch(new Request(workerOrigin + pathname, {
    method: 'PUT', body, headers: { Authorization: `Bearer ${token}`, ...precondition },
  }), env)
  const media = `/v1/media/${sha256(png)}`
  assert.equal((await put(media, png)).status, 200)
  const entry = {
    id: 'smoke-say', title: '测试说说', date: '2099-01-01',
    parts: [{ text: '初次发布 <em>纯文本</em>' }, { image: sha256(png), alt: '原图' }],
  }
  const first = snapshotOf([entry])
  assert.equal((await put('/v1/snapshot', JSON.stringify(first), { 'If-None-Match': '*' })).status, 200)
  const home = await page('/')
  const list = await page('/say')
  const detail = await page('/say/smoke-say')
  for (const result of [home, list, detail]) {
    assert.equal(result.status, 200)
    assert.match(result.headers.get('cache-control'), /no-store/)
    assert.match(result.html, /初次发布/)
    assert.match(result.html, /data-lightbox-src="http:\/\/127\.0\.0\.1:/)
    assert.doesNotMatch(result.html, /<em>纯文本<\/em>/)
  }
  assert.match(home.html, /href="\/say"/)
  assert.match(list.html, /href="\/say\/smoke-say"/)
  assert.equal((await fetch(workerOrigin + media)).status, 200)
  const edited = snapshotOf([{ ...entry, parts: [{ text: '立即可见的改动' }] }])
  assert.equal((await put('/v1/snapshot', JSON.stringify(edited), { 'If-Match': `"${first.revision}"` })).status, 200)
  assert.match((await page('/say/smoke-say')).html, /立即可见的改动/)
  assert.equal((await fetch(workerOrigin + media)).status, 404)
  const empty = snapshotOf([])
  assert.equal((await put('/v1/snapshot', JSON.stringify(empty), { 'If-Match': `"${edited.revision}"` })).status, 200)
  assert.match((await page('/say')).html, /还没有说说/)
  assert.equal((await page('/say/smoke-say')).status, 404)
  assert.doesNotMatch((await page('/')).html, /立即可见的改动/)
  workerUnavailable = true
  assert.match((await page('/say')).html, /暂时无法加载说说/)
  assert.equal((await page('/')).status, 200)
})
