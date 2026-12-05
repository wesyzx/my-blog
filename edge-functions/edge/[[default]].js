/**
 * EdgeOne 边缘读代理（试验）。
 *
 * `/edge/<source>/<path>` 转发到对应的 Cloudflare Worker，命中边缘缓存时不再回源：
 *
 *   /edge/shelf/v1/snapshot   -> https://shelf.215320.xyz/v1/snapshot
 *   /edge/say/v1/media/<hash> -> https://say.215320.xyz/v1/media/<hash>
 *
 * 只接管读请求。写请求（快照发布、相册上传）仍然直连 Worker，代理层不做鉴权转发，
 * 免得把 Bearer token 散到多一层。
 *
 * `/edge/_probe` 用来现场验证缓存能力：`?write=1` 会真的写入一条再读回来。
 */

const SOURCES = {
  say: { origin: 'https://say.215320.xyz', env: 'EDGE_ORIGIN_SAY' },
  posts: { origin: 'https://posts.215320.xyz', env: 'EDGE_ORIGIN_POSTS' },
  shelf: { origin: 'https://shelf.215320.xyz', env: 'EDGE_ORIGIN_SHELF' },
  img: { origin: 'https://img.215320.xyz', env: 'EDGE_ORIGIN_IMG' },
  workouts: { origin: 'https://workouts.215320.xyz', env: 'EDGE_ORIGIN_WORKOUTS' },
}

const CACHE_NAME = 'edge-read-proxy'
const SNAPSHOT_TTL = 60
const ASSET_TTL = 86400
const MEDIA_TTL = 31536000
const ASSET_PATTERN = /\.(?:jpe?g|png|webp|avif|gif|svg|mp4|mov|pdf|ico)$/i

function ttlFor(pathname) {
  if (pathname.includes('/v1/media/')) return MEDIA_TTL
  if (pathname.startsWith('/webp/') || ASSET_PATTERN.test(pathname)) return ASSET_TTL
  return SNAPSHOT_TTL
}

async function openCache() {
  try {
    if (typeof caches === 'undefined' || !caches) return null
    if (caches.default) return caches.default
    return await caches.open(CACHE_NAME)
  } catch {
    return null
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

function copyHeaders(upstream, ttl, marker) {
  const headers = new Headers()
  for (const [name, value] of upstream.headers) {
    // 逐跳头和长度由运行时重新生成，转发会把响应卡住。
    if (['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'set-cookie'].includes(name.toLowerCase())) continue
    headers.set(name, value)
  }
  headers.set('Cache-Control', `public, max-age=${ttl}, s-maxage=${ttl}`)
  headers.set('X-Edge-Proxy', marker)
  return headers
}

async function probe(context, url) {
  const cache = await openCache()
  const result = {
    runtime: {
      cacheApi: typeof caches,
      cacheDefault: !!(typeof caches !== 'undefined' && caches && caches.default),
      process: typeof process,
      fetch: typeof fetch,
      waitUntil: typeof context.waitUntil,
    },
    envKeys: Object.keys(context.env || {}),
    geo: context.request.eo?.geo ?? null,
    now: new Date().toISOString(),
  }
  if (!cache) {
    result.cache = 'unavailable'
    return json(result)
  }

  const key = new Request(`${url.origin}/edge/_probe?selftest`, { method: 'GET' })
  const before = await cache.match(key)
  result.cache = { matchedBefore: !!before }

  if (url.searchParams.get('write') === '1') {
    const marker = new Date().toISOString()
    const stored = new Response(marker, { headers: { 'Cache-Control': 'public, max-age=30', 'Content-Type': 'text/plain' } })
    try {
      await cache.put(key, stored)
      const read = await cache.match(key)
      result.cache.put = 'ok'
      result.cache.readBack = read ? await read.text() : null
      result.cache.sameValue = result.cache.readBack === marker
    } catch (error) {
      result.cache.put = `failed: ${error?.message ?? error}`
    }
  }
  return json(result)
}

export default async function onRequest(context) {
  const { request } = context
  const url = new URL(request.url)
  const parts = url.pathname.split('/').filter(Boolean)
  // parts[0] === 'edge'
  const source = parts[1] ?? ''
  const rest = parts.slice(2)

  if (source === '_probe') return probe(context, url)

  const target = SOURCES[source]
  if (!target) {
    return json({ error: 'unknown source', sources: Object.keys(SOURCES) }, 404)
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'read only proxy; write directly to the worker' }, 405)
  }

  const origin = (context.env && context.env[target.env]) || target.origin
  const upstreamUrl = new URL(`/${rest.join('/')}`, origin)
  upstreamUrl.search = url.search
  const ttl = ttlFor(upstreamUrl.pathname)

  const cache = await openCache()
  const cacheKey = request.method === 'GET' ? new Request(url.toString(), { method: 'GET' }) : null
  if (cache && cacheKey) {
    const hit = await cache.match(cacheKey)
    if (hit) {
      const headers = new Headers(hit.headers)
      headers.set('X-Edge-Proxy', 'hit')
      return new Response(hit.body, { status: hit.status, headers })
    }
  }

  let upstream
  try {
    upstream = await fetch(upstreamUrl.toString(), {
      method: request.method,
      headers: {
        Accept: request.headers.get('accept') || '*/*',
        'Accept-Encoding': 'identity',
        'User-Agent': 'guanyan-edge-proxy/0.1',
      },
      redirect: 'follow',
    })
  } catch (error) {
    return json({ error: 'upstream fetch failed', message: String(error?.message ?? error) }, 502)
  }

  const marker = cache ? 'miss' : 'no-cache-api'
  const response = new Response(upstream.body, {
    status: upstream.status,
    headers: copyHeaders(upstream, ttl, marker),
  })

  if (cache && cacheKey && upstream.ok) {
    const toCache = response.clone()
    const task = cache.put(cacheKey, toCache).catch(() => {})
    if (typeof context.waitUntil === 'function') context.waitUntil(task)
  }

  return response
}
