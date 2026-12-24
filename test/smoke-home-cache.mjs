// Run after a standalone Next production build, e.g. node test/smoke-home-cache.mjs mainland
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { get } from 'node:http'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

const mode = process.argv[2]
assert.ok(['mainland', 'international', 'off'].includes(mode), 'choose mainland, international or off')
const host = mode === 'international' ? 'blog.guanyan.me' : 'guanyan.me'
const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise(resolve => listener.close(resolve))
const server = spawn(process.execPath, ['.next/standalone/server.js'], {
  env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: String(port) }, stdio: ['ignore', 'ignore', 'inherit'],
})

function request(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = get({ hostname: '127.0.0.1', port, path, headers: { host, accept: 'text/html', ...headers },
      signal: AbortSignal.timeout(15000) }, res => {
      let body = ''
      res.setEncoding('utf8').on('data', chunk => { body += chunk })
      res.on('error', reject).on('end', () => resolve({ body, headers: res.headers, status: res.statusCode }))
    })
    req.on('error', reject)
  })
}

try {
  for (let i = 0; ; i++) {
    try { await request('/robots.txt'); break } catch (error) {
      if (error.code !== 'ECONNREFUSED' || i >= 80 || server.exitCode !== null) throw error
      await delay(100)
    }
  }
  for (let i = 0; i < 2; i++) {
    const { headers, status, body } = await request('/')
    console.log(host, status, headers['x-blog-route'], headers['x-nextjs-cache'], headers['cache-control'], headers['eo-cdn-cache-control'])
    assert.equal(status, 200)
    if (i === 0 && mode === 'mainland') {
      const links = Array.from(body.matchAll(/<link [^>]*href="([^"]+)"/g), match => match[1])
      for (const path of ['/favicon.ico', '/icon.png', '/apple-icon.png']) {
        const url = links.find(link => link.startsWith(path + '?'))
        assert.ok(url && url.length > path.length + 1, path)
        const icon = await request(url)
        assert.equal(icon.status, 200, url)
        assert.equal(icon.headers['cache-control'], 'public, max-age=604800', url)
        const preview = await request(url, { host: 'preview.example' })
        assert.notEqual(preview.headers['cache-control'], 'public, max-age=604800', url)
      }
    }
    assert.match(body, /rel="canonical" href="https:\/\/guanyan.me\/?"/)
    assert.doesNotMatch(body, /name="robots" content="noindex|class="home-degraded"/)
    if (mode === 'off') {
      assert.equal(headers['x-blog-route'], undefined)
      assert.match(headers['cache-control'], /no-store/)
    } else {
      assert.equal(headers['x-blog-route'], 'home-isr')
      if (i === 0 && headers['x-nextjs-cache'] === 'STALE') await delay(5500)
      assert.match(headers['x-nextjs-cache'], i === 0 ? /^(HIT|STALE|REVALIDATED)$/ : /^HIT$/)
      assert.equal(headers['eo-cdn-cache-control'], mode === 'mainland'
        ? 'public, s-maxage=60, stale-while-revalidate=60, durable'
        : 'public, s-maxage=15, must-revalidate, durable')
      if (mode === 'mainland') {
        assert.match(headers['cache-control'], /s-maxage=60, stale-while-revalidate=60$/)
      }
    }
  }
  for (const [path, extra] of [['/', { cookie: 'example=1' }], ['/?home_retry=1'], ['/', { rsc: '1' }],
    ['/', { host: 'preview.example' }], ['/posts'], ['/posts?page=2'], ['/shelf'], ['/api/revalidate']]) {
    let { headers, status } = await request(path, extra)
    console.log(path, Object.keys(extra || {}), status, headers['x-blog-route'], headers['cache-control'])
    if (extra?.rsc && status === 307) {
      assert.equal(headers['x-blog-route'], undefined)
      const target = new URL(headers.location, 'https://' + host)
      assert.equal(target.pathname, '/')
      assert.ok(target.searchParams.has('_rsc'))
      const flight = await request(target.pathname + target.search, extra)
      headers = flight.headers
      status = flight.status
    }
    assert.equal(status, path === '/api/revalidate' ? 405 : 200, path)
    assert.equal(headers['x-blog-route'], undefined, path)
    assert.equal(headers['eo-cdn-cache-control'], undefined, path)
    assert.match(headers['cache-control'], /no-store/, path)
    if (extra?.rsc) assert.match(headers['content-type'], /text\/x-component/)
  }
  console.log('Anonymous home and 8 bypass cases passed')
} finally {
  if (server.exitCode === null) server.kill()
}
