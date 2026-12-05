/**
 * EdgeOne 边缘层（试验）。
 *
 * 两个职责：
 *
 * 1. `/edge/shelf/v1/snapshot` —— 书架快照走 KV 读，不跨境。
 *    KV 里没有、或者过期超过 STALE_MS 时，函数自己去 Cloudflare 拉一次再回填；
 *    回填在 waitUntil 里做，所以除了第一次，读请求都不会等跨境那一趟。
 *    这不是"把 Cloudflare 换成 EdgeOne"，而是"把读缓存放在国内"。
 *
 * 2. `/edge/<source>/<path>` —— 其余读接口的只读代理，作对照和兜底。
 *
 * 3. `/edge/_probe` —— 现场自检：KV 绑定是否就位、读写是否可用、缓存是否命中。
 *
 * KV 绑定名默认 `SHELF_KV`，可以用环境变量 EDGE_SHELF_KV_BINDING 改名。
 * 绑定对象可能是全局变量，也可能挂在 context.env 上，两种都探。
 */

const SOURCES = {
  say: { origin: 'https://say.215320.xyz', env: 'EDGE_ORIGIN_SAY' },
  posts: { origin: 'https://posts.215320.xyz', env: 'EDGE_ORIGIN_POSTS' },
  shelf: { origin: 'https://shelf.215320.xyz', env: 'EDGE_ORIGIN_SHELF' },
  img: { origin: 'https://img.215320.xyz', env: 'EDGE_ORIGIN_IMG' },
  workouts: { origin: 'https://workouts.215320.xyz', env: 'EDGE_ORIGIN_WORKOUTS' },
}

const SHELF_KEY = 'shelf/snapshot'
const SHELF_HOST = 'https://shelf.215320.xyz'
const FRESH_MS = 60 * 1000
const STALE_MS = 6 * 60 * 60 * 1000
const CACHE_NAME = 'edge-read-proxy'
const SNAPSHOT_TTL = 60
const ASSET_TTL = 86400
const MEDIA_TTL = 31536000
const ASSET_PATTERN = /\.(?:jpe?g|png|webp|avif|gif|svg|mp4|mov|pdf|ico)$/i

function shellOrigin(context) {
  return (context.env && context.env.EDGE_ORIGIN_SHELF) || SHELF_HOST
}

/** KV 绑定有全局变量和 context.env 两种挂法，顺序都试一遍。 */
function resolveKV(context, envName) {
  const name = (context.env && context.env[envName]) || envName
  const candidates = [context.env?.[name], globalThis[name], context.env?.[envName]]
  for (const binding of candidates) {
    if (binding && typeof binding.get === 'function') return binding
  }
  return null
}

async function kvGetText(kv, key) {
  const value = await kv.get(key)
  if (value == null) return null
  return typeof value === 'string' ? value : String(value)
}

async function kvPutText(kv, key, text) {
  if (typeof kv.put === 'function') return await kv.put(key, text)
  if (typeof kv.set === 'function') return await kv.set(key, text)
  throw new Error('KV binding exposes neither put() nor set()')
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  })
}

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

function copyHeaders(upstream, ttl, marker) {
  const headers = new Headers()
  for (const [name, value] of upstream.headers) {
    if (['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'set-cookie'].includes(name.toLowerCase())) continue
    headers.set(name, value)
  }
  headers.set('Cache-Control', `public, max-age=${ttl}, s-maxage=${ttl}`)
  headers.set('X-Edge-Proxy', marker)
  return headers
}

function shelfResponse(body, source, ageSeconds) {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // 新鲜度由 KV 记录里的时间决定，别让 CDN 再缓存一层。
      'Cache-Control': 'no-store',
      'X-Edge-Shelf': source,
      'X-Edge-Shelf-Age': String(ageSeconds),
    },
  })
}

async function fetchShelfSnapshot(origin) {
  const response = await fetch(`${origin}/v1/snapshot`, {
    headers: { Accept: 'application/json', 'User-Agent': 'guanyan-edge-shelf/0.1' },
    redirect: 'follow',
  })
  if (!response.ok) throw new Error(`upstream ${response.status}`)
  return await response.text()
}

/** 读 KV；冷启动或过期时刷新，刷新本身不阻塞响应。 */
async function serveShelf(context, rest) {
  const envName = (context.env && context.env.EDGE_SHELF_KV_BINDING) || 'SHELF_KV'
  const kv = resolveKV(context, envName)
  const origin = shellOrigin(context)
  if (!kv) return { kv: false, response: await proxySource(context, 'shelf', rest) }

  let record = null
  try {
    const raw = await kvGetText(kv, SHELF_KEY)
    if (raw) record = JSON.parse(raw)
  } catch {
    record = null
  }

  const age = record ? Date.now() - Number(record.fetchedAt || 0) : Infinity
  const refresh = async () => {
    try {
      const body = await fetchShelfSnapshot(origin)
      JSON.parse(body) // 只回填合法 JSON，坏数据不污染缓存
      await kvPutText(kv, SHELF_KEY, JSON.stringify({ fetchedAt: Date.now(), body }))
    } catch {
      // 上游抖动时保留旧值，下一轮再试。
    }
  }

  if (record?.body && age <= FRESH_MS) {
    return { kv: true, response: shelfResponse(record.body, 'kv', Math.round(age / 1000)) }
  }
  if (record?.body && age <= STALE_MS) {
    if (typeof context.waitUntil === 'function') context.waitUntil(refresh())
    return { kv: true, response: shelfResponse(record.body, 'kv-stale', Math.round(age / 1000)) }
  }

  // 完全没有可用值：只能同步取一次（每次部署后的第一发）。
  try {
    const body = await fetchShelfSnapshot(origin)
    if (typeof context.waitUntil === 'function') {
      context.waitUntil(kvPutText(kv, SHELF_KEY, JSON.stringify({ fetchedAt: Date.now(), body })).catch(() => {}))
    }
    return { kv: true, response: shelfResponse(body, 'kv-cold', 0) }
  } catch {
    return { kv: true, response: await proxySource(context, 'shelf', rest) }
  }
}

async function proxySource(context, source, rest) {
  const url = new URL(context.request.url)
  const target = SOURCES[source]
  const origin = (context.env && context.env[target.env]) || target.origin
  const upstreamUrl = new URL(`/${rest.join('/')}`, origin)
  upstreamUrl.search = url.search
  const ttl = ttlFor(upstreamUrl.pathname)

  const cache = await openCache()
  const cacheKey = context.request.method === 'GET' ? new Request(url.toString(), { method: 'GET' }) : null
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
      method: context.request.method,
      headers: {
        Accept: context.request.headers.get('accept') || '*/*',
        'Accept-Encoding': 'identity',
        'User-Agent': 'guanyan-edge-proxy/0.2',
      },
      redirect: 'follow',
    })
  } catch (error) {
    return json({ error: 'upstream fetch failed', message: String(error?.message ?? error) }, 502)
  }

  const response = new Response(upstream.body, {
    status: upstream.status,
    headers: copyHeaders(upstream, ttl, cache ? 'miss' : 'no-cache-api'),
  })

  if (cache && cacheKey && upstream.ok) {
    const toCache = response.clone()
    const task = cache.put(cacheKey, toCache).catch(() => {})
    if (typeof context.waitUntil === 'function') context.waitUntil(task)
  }
  return response
}

async function probe(context, url) {
  const envName = (context.env && context.env.EDGE_SHELF_KV_BINDING) || 'SHELF_KV'
  const kv = resolveKV(context, envName)
  const result = {
    runtime: {
      cacheApi: typeof caches,
      cacheDefault: !!(typeof caches !== 'undefined' && caches && caches.default),
      process: typeof process,
      waitUntil: typeof context.waitUntil,
    },
    kv: {
      bindingName: envName,
      bound: !!kv,
      methods: kv ? ['get', 'put', 'set', 'delete', 'list'].filter((name) => typeof kv[name] === 'function') : [],
    },
    now: new Date().toISOString(),
  }

  if (kv && url.searchParams.get('read') === '1') {
    try {
      const raw = await kvGetText(kv, SHELF_KEY)
      const record = raw ? JSON.parse(raw) : null
      result.kv.record = record
        ? { ageSeconds: Math.round((Date.now() - Number(record.fetchedAt || 0)) / 1000), bytes: String(record.body || '').length }
        : null
    } catch (error) {
      result.kv.error = String(error?.message ?? error)
    }
  }

  if (kv && url.searchParams.get('write') === '1') {
    const marker = new Date().toISOString()
    try {
      await kvPutText(kv, 'edge/probe', marker)
      const read = await kvGetText(kv, 'edge/probe')
      result.kv.write = read === marker ? 'ok' : `mismatch: ${read}`
    } catch (error) {
      result.kv.write = `failed: ${error?.message ?? error}`
    }
  }

  return json(result)
}

export default async function onRequest(context) {
  const { request } = context
  const url = new URL(request.url)
  const parts = url.pathname.split('/').filter(Boolean)
  const source = parts[1] ?? ''
  const rest = parts.slice(2)

  if (source === '_probe') return probe(context, url)
  if (source === 'shelf' && rest.join('/') === 'v1/snapshot' && request.method === 'GET') {
    return (await serveShelf(context, rest)).response
  }

  const target = SOURCES[source]
  if (!target) return json({ error: 'unknown source', sources: Object.keys(SOURCES) }, 404)
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'read only proxy; write directly to the worker' }, 405)
  }
  return proxySource(context, source, rest)
}
