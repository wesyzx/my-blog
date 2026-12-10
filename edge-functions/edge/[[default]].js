/**
 * EdgeOne 边缘层（试验）。
 *
 * 三个职责：
 *
 * 1. `/edge/shelf/v1/snapshot` —— 书架快照走 KV 读，不跨境。
 *    KV 里没有、或者过期超过 STALE_MS 时，函数自己去 Cloudflare 拉一次再回填；
 *    回填在 waitUntil 里做，所以除了第一次，读请求都不会等跨境那一趟。
 *    这不是"把 Cloudflare 换成 EdgeOne"，而是"把读缓存放在国内"。
 *
 * 2. `/edge/posts/*` —— 博文正文进 KV，图片继续走 Cloudflare R2。
 *    全量快照按"索引 + 每篇一个 key"拆开（KV 单 value 只有 1 MB 量级）：
 *      posts/index        列表页要的元数据
 *      posts/post/<slug>  单篇正文
 *    对外仍然提供 `/v1/snapshot`，由索引和单篇拼回去，站点侧不用改契约。
 *
 * 3. `/edge/media/<source>/v1/media/<sha256>` —— 公开小图的同站边缘入口。
 *    首次读取从对应 R2 Worker 回源并写入 MEDIA_KV，之后直接返回 KV 二进制。
 *    这条路由只有 GET/HEAD，没有公开写接口；撤回仍由 R2 Worker 的活动快照控制。
 *
 * 4. `/edge/<source>/<path>` —— 其余读接口的只读代理，作对照和兜底。
 *
 * 4. `/edge/_probe` —— 现场自检：KV 绑定是否就位、读写是否可用、缓存是否命中。
 *
 * KV 绑定名默认 `SHELF_KV` / `POSTS_KV`，可以用环境变量
 * EDGE_SHELF_KV_BINDING / EDGE_POSTS_KV_BINDING 改名。
 * 绑定对象可能是全局变量，也可能挂在 context.env 上，两种都探。
 */

const SOURCES = {
  say: { origin: 'https://say.215320.xyz', env: 'EDGE_ORIGIN_SAY' },
  posts: { origin: 'https://posts.215320.xyz', env: 'EDGE_ORIGIN_POSTS' },
  // 书影音 Worker 已迁移到 media.215320.xyz；保留 shelf source 名称只是兼容旧路径。
  shelf: { origin: 'https://media.215320.xyz', env: 'EDGE_ORIGIN_SHELF' },
  img: { origin: 'https://img.215320.xyz', env: 'EDGE_ORIGIN_IMG' },
  workouts: { origin: 'https://workouts.215320.xyz', env: 'EDGE_ORIGIN_WORKOUTS' },
}

const SHELF_KEY = 'shelf/snapshot'
const SHELF_HOST = 'https://media.215320.xyz'
const POSTS_INDEX_KEY = 'posts/index'
const POSTS_POST_PREFIX = 'posts/post/'
const POSTS_HOST = 'https://posts.215320.xyz'
const POSTS_FRESH_MS = 5 * 60 * 1000
const POSTS_STALE_MS = 24 * 60 * 60 * 1000
const SOURCE_KV_FRESH_MS = 5 * 60 * 1000
const SOURCE_KV_STALE_MS = 24 * 60 * 60 * 1000
const SOURCE_KV_BINDINGS = { say: 'SAY_KV', workouts: 'WORKOUTS_KV' }
const MAX_POST_VALUE_BYTES = 1024 * 1024
const POST_SLUG = /^[^\u0000-\u001f\u007f/\\?#%]{1,200}$/u
const FRESH_MS = 60 * 1000
const STALE_MS = 6 * 60 * 60 * 1000
const CACHE_NAME = 'edge-read-proxy'
const SNAPSHOT_TTL = 60
const ASSET_TTL = 86400
const MEDIA_TTL = 31536000
const SMALL_MEDIA_BYTES = 1000000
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

async function kvDeleteKey(kv, key) {
  if (typeof kv.delete === 'function') return await kv.delete(key)
  if (typeof kv.remove === 'function') return await kv.remove(key)
  throw new Error('KV binding exposes no delete()')
}

function mediaKV(context) {
  return resolveKV(context, (context.env && context.env.EDGE_MEDIA_KV_BINDING) || 'MEDIA_KV')
}

function mediaOrigin(context, source) {
  const target = SOURCES[source]
  if (!target) return null
  return (context.env && context.env[target.env]) || target.origin
}

function mediaType(value) {
  const type = value?.type || value?.contentType
  return typeof type === 'string' && /^(image\/(?:jpeg|png|webp|gif|avif)|application\/pdf)$/i.test(type)
    ? type.toLowerCase() : null
}

async function serveMedia(context, source, digest) {
  if (!/^[a-f0-9]{64}$/.test(digest) || !['shelf', 'say', 'posts'].includes(source)) {
    return new Response(null, { status: 404 })
  }
  const kv = mediaKV(context)
  const key = `media/${digest}`
  const metaKey = `${key}.meta`
  const origin = mediaOrigin(context, source)
  if (!origin) return new Response(null, { status: 503 })
  let upstream
  try {
    upstream = await fetch(`${origin}/v1/media/${digest}`, { redirect: 'error' })
  } catch { return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } }) }
  const headers = new Headers(upstream.headers)
  if (!upstream.ok) return new Response(upstream.body, { status: upstream.status, headers })
  const type = mediaType({ type: headers.get('content-type') })
  const length = Number(headers.get('content-length'))
  if (!type || !Number.isInteger(length) || length <= 0 || length >= SMALL_MEDIA_BYTES || !upstream.body) {
    return new Response(upstream.body, { status: upstream.status, headers })
  }
  const bytes = await upstream.arrayBuffer()
  // Always validate the active R2 snapshot first. This preserves immediate 404
  // after withdrawal even when a previous copy is still present in MEDIA_KV.
  if (kv) {
    try {
      const rawMeta = await kv.get(metaKey, { type: 'json' })
      const meta = typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta
      const cached = await kv.get(key, { type: 'arrayBuffer' })
      if (cached && meta?.size === bytes.byteLength && mediaType(meta)) {
        headers.set('Content-Type', mediaType(meta))
        headers.set('Content-Length', String(meta.size))
        headers.set('Cache-Control', 'public, max-age=31536000, immutable')
        headers.set('X-Edge-Media', 'kv')
        headers.set('X-Content-Type-Options', 'nosniff')
        return new Response(cached, { status: 200, headers })
      }
    } catch {}
  }
  if (kv) {
    try {
      await kv.put(key, bytes)
      await kv.put(metaKey, JSON.stringify({ type, size: bytes.byteLength }))
    } catch {}
  }
  headers.set('Content-Type', type)
  headers.set('Content-Length', String(bytes.byteLength))
  headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  headers.set('X-Edge-Media', kv ? 'r2-fallback' : 'r2')
  headers.set('X-Content-Type-Options', 'nosniff')
  return new Response(bytes, { status: 200, headers })
}

function postsOrigin(context) {
  return (context.env && context.env.EDGE_ORIGIN_POSTS) || POSTS_HOST
}

function postsKV(context) {
  return resolveKV(context, (context.env && context.env.EDGE_POSTS_KV_BINDING) || 'POSTS_KV')
}

function isPostSlug(value) {
  return typeof value === 'string' && POST_SLUG.test(value) && value !== '.' && value !== '..'
}

function postKey(slug) {
  return `${POSTS_POST_PREFIX}${slug}`
}

/** 只做结构检查：字段合法性由发布侧的 posts-contract 把关，边缘层不重复实现。 */
function readPostsSnapshot(value) {
  const snapshot = /** @type {any} */ (value)
  if (!snapshot || snapshot.version !== 1 || snapshot.complete !== true ||
      typeof snapshot.revision !== 'string' || !Array.isArray(snapshot.entries)) return null
  const slugs = new Set()
  for (const entry of snapshot.entries) {
    if (!entry || !isPostSlug(entry.slug) || slugs.has(entry.slug) ||
        typeof entry.content !== 'string' || typeof entry.title !== 'string') return null
    slugs.add(entry.slug)
  }
  return snapshot
}

function postsIndex(snapshot) {
  return {
    version: 1,
    complete: true,
    revision: snapshot.revision,
    updatedAt: Date.now(),
    entries: snapshot.entries.map(({ slug, title, date, category, tags, excerpt, cover, published }) => ({
      slug, title, date, category, tags, excerpt, cover, published,
    })),
  }
}

/** 拆成索引 + 每篇一个 key，分批写，避免一次性打爆 KV 并发。 */
async function storePostsSnapshot(kv, snapshot) {
  const index = postsIndex(snapshot)
  const pairs = [
    [POSTS_INDEX_KEY, JSON.stringify({ fetchedAt: index.updatedAt, body: JSON.stringify(index) })],
    ...snapshot.entries.map((entry) => [
      postKey(entry.slug),
      JSON.stringify({ updatedAt: index.updatedAt, body: JSON.stringify(entry) }),
    ]),
  ]
  for (let offset = 0; offset < pairs.length; offset += 6) {
    await Promise.all(pairs.slice(offset, offset + 6).map(([key, value]) => kvPutText(kv, key, value)))
  }
}

/** 写了就不等：有 waitUntil 就丢进去，没有就同步等（本地测试会走这条）。 */
function storeInBackground(context, kv, snapshot) {
  const task = storePostsSnapshot(kv, snapshot).catch(() => {})
  if (typeof context.waitUntil === 'function') context.waitUntil(task)
  return task
}

async function fetchPostsSnapshot(context) {
  const response = await fetch(new URL('/v1/snapshot', postsOrigin(context)).toString(), {
    headers: { Accept: 'application/json', 'User-Agent': 'guanyan-edge-posts/0.1' },
    redirect: 'follow',
  })
  if (!response.ok) throw new Error(`upstream ${response.status}`)
  return readPostsSnapshot(JSON.parse(await response.text()))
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
  const envName = (context.env && (context.env.EDGE_MEDIA_KV_BINDING || context.env.EDGE_SHELF_KV_BINDING)) || 'MEDIA_KV'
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

/* ---------------- 说说/运动：JSON 优先走 EdgeOne KV ---------------- */

function sourceKV(context, source) {
  const defaultName = SOURCE_KV_BINDINGS[source]
  if (!defaultName) return null
  const envName = (context.env && `${source.toUpperCase()}_KV_BINDING`) || defaultName
  return resolveKV(context, envName)
}

function sourceKVKey(source, request) {
  const url = new URL(request.url)
  const path = url.pathname.split('/').filter(Boolean).slice(2).join('/')
  const query = url.searchParams.toString()
  return `${source}/${path}${query ? `?${query}` : ''}`
}

function sourceKVResponse(body, source, marker, ageSeconds = 0) {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Edge-Source': source,
      'X-Edge-KV': marker,
      'X-Edge-KV-Age': String(ageSeconds),
    },
  })
}

async function refreshSourceKV(context, source, key, kv) {
  const upstream = await proxySource(context, source, context.request.url.split('/').slice(5))
  if (!upstream.ok) throw new Error(`upstream ${upstream.status}`)
  const contentType = upstream.headers.get('content-type') || ''
  if (!contentType.includes('json')) throw new Error('source response is not JSON')
  const body = await upstream.text()
  JSON.parse(body)
  await kvPutText(kv, key, JSON.stringify({ fetchedAt: Date.now(), body }))
  return body
}

async function serveSourceKV(context, source, rest) {
  const kv = sourceKV(context, source)
  if (!kv) return proxySource(context, source, rest)
  const key = sourceKVKey(source, context.request)
  let record = null
  try { record = readRecord(await kvGetText(kv, key)) } catch { record = null }
  const age = record ? Date.now() - Number(record.fetchedAt || 0) : Infinity

  if (record?.body && age <= SOURCE_KV_FRESH_MS) {
    return sourceKVResponse(record.body, source, 'hit', Math.round(age / 1000))
  }
  if (record?.body && age <= SOURCE_KV_STALE_MS) {
    if (typeof context.waitUntil === 'function') context.waitUntil(refreshSourceKV(context, source, key, kv).catch(() => {}))
    return sourceKVResponse(record.body, source, 'stale', Math.round(age / 1000))
  }

  try {
    const body = await refreshSourceKV(context, source, key, kv)
    return sourceKVResponse(body, source, 'cold')
  } catch {
    return proxySource(context, source, rest)
  }
}

/* ---------------- 博文：正文进 KV，图片留在 R2 ---------------- */

function postsResponse(body, source, extra = {}) {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // 新鲜度由 KV 记录里的时间决定，别让 CDN 再缓存一层。
      'Cache-Control': 'no-store',
      'X-Edge-Posts': source,
      ...extra,
    },
  })
}

function readRecord(raw) {
  if (!raw) return null
  try {
    const record = JSON.parse(raw)
    if (!record || typeof record.body !== 'string') return null
    return record
  } catch {
    return null
  }
}

/** 从 Cloudflare 拉全量快照，拆成索引和单篇写进 KV。 */
async function refreshPosts(context, kv) {
  const snapshot = await fetchPostsSnapshot(context)
  if (!snapshot) throw new Error('invalid posts snapshot')
  if (kv) await storePostsSnapshot(kv, snapshot)
  return { snapshot, index: postsIndex(snapshot) }
}

async function servePostsIndex(context) {
  const kv = postsKV(context)
  let record = null
  if (kv) {
    try {
      record = readRecord(await kvGetText(kv, POSTS_INDEX_KEY))
    } catch {
      record = null
    }
    const age = record ? Date.now() - Number(record.fetchedAt || 0) : Infinity
    if (record && age <= POSTS_STALE_MS) {
      if (age > POSTS_FRESH_MS && typeof context.waitUntil === 'function') {
        context.waitUntil(refreshPosts(context, kv).catch(() => {}))
      }
      return postsResponse(record.body, age <= POSTS_FRESH_MS ? 'kv' : 'kv-stale', {
        'X-Edge-Posts-Age': String(Math.round(age / 1000)),
      })
    }
  }

  // 没有索引：取一次快照，先把列表吐出去，落 KV 的事交给 waitUntil。
  try {
    const snapshot = await fetchPostsSnapshot(context)
    if (!snapshot) throw new Error('invalid posts snapshot')
    if (kv) storeInBackground(context, kv, snapshot)
    return postsResponse(JSON.stringify(postsIndex(snapshot)), 'kv-cold')
  } catch {
    return json({ error: 'posts unavailable' }, 502)
  }
}

async function servePostsPost(context, slug) {
  if (!isPostSlug(slug)) return json({ error: 'invalid post slug' }, 400)
  const kv = postsKV(context)
  if (kv) {
    try {
      const record = readRecord(await kvGetText(kv, postKey(slug)))
      if (record) {
        return postsResponse(record.body, 'kv', {
          'X-Edge-Posts-Age': String(Math.round((Date.now() - Number(record.updatedAt || 0)) / 1000)),
        })
      }
    } catch {
      // 读失败就当没命中，走下面的一次性回源。
    }
  }

  try {
    const snapshot = await fetchPostsSnapshot(context)
    if (!snapshot) throw new Error('invalid posts snapshot')
    const entry = snapshot.entries.find((post) => post.slug === slug)
    if (!entry) return json({ error: 'post not found' }, 404)
    if (kv) {
      const task = storeInBackground(context, kv, snapshot)
      if (typeof context.waitUntil !== 'function') await task
    }
    return postsResponse(JSON.stringify(entry), 'kv-cold')
  } catch {
    return json({ error: 'posts unavailable' }, 502)
  }
}

/** 老契约：把索引和各篇拼回一份快照，站点侧不用改读法。 */
async function servePostsSnapshot(context) {
  const kv = postsKV(context)
  if (!kv) return proxySource(context, 'posts', ['v1', 'snapshot'])

  let index = null
  try {
    const record = readRecord(await kvGetText(kv, POSTS_INDEX_KEY))
    if (record) index = JSON.parse(record.body)
  } catch {
    index = null
  }

  if (index && Array.isArray(index.entries)) {
    const raws = await Promise.all(index.entries.map((entry) =>
      kvGetText(kv, postKey(entry.slug)).catch(() => null)))
    const records = raws.map(readRecord)
    if (records.every((record) => record != null)) {
      try {
        const entries = records.map((record) => JSON.parse(record.body))
        const body = JSON.stringify({ version: 1, complete: true, revision: index.revision, entries })
        return postsResponse(body, 'kv-stitched', { 'X-Edge-Posts-Count': String(entries.length) })
      } catch {
        // 有坏值就整份重建。
      }
    }
  }

  try {
    const { snapshot } = await refreshPosts(context, kv)
    return postsResponse(JSON.stringify(snapshot), 'kv-cold')
  } catch {
    return proxySource(context, 'posts', ['v1', 'snapshot'])
  }
}

function postsAuthorized(context) {
  const token = context.env && context.env.EDGE_POSTS_TOKEN
  if (!token) return false
  return context.request.headers.get('authorization') === `Bearer ${token}`
}

async function readJsonBody(context) {
  const text = await context.request.text()
  const bytes = new TextEncoder().encode(text).length
  if (bytes > MAX_POST_VALUE_BYTES) return { status: 413, error: `value exceeds ${MAX_POST_VALUE_BYTES} bytes` }
  try {
    return { text, value: JSON.parse(text) }
  } catch {
    return { status: 400, error: 'invalid JSON' }
  }
}

/** 发布侧逐篇推：PUT admin/index、PUT/DELETE admin/post/<slug>。 */
async function handlePostsAdmin(context, method, kind, slug) {
  if (!postsAuthorized(context)) return json({ error: 'unauthorized' }, 401)
  const kv = postsKV(context)
  if (!kv) return json({ error: 'POSTS_KV not bound' }, 503)

  if (kind === 'index') {
    if (method !== 'PUT') return json({ error: 'method not allowed' }, 405)
    const body = await readJsonBody(context)
    if (body.error) return json({ error: body.error }, body.status)
    const index = body.value
    if (!index || index.version !== 1 || typeof index.revision !== 'string' || !Array.isArray(index.entries)) {
      return json({ error: 'invalid index' }, 400)
    }
    if (!index.entries.every((entry) => entry && isPostSlug(entry.slug))) return json({ error: 'invalid index entry' }, 400)
    await kvPutText(kv, POSTS_INDEX_KEY, JSON.stringify({ fetchedAt: Date.now(), body: body.text }))
    return json({ ok: true, key: POSTS_INDEX_KEY, posts: index.entries.length })
  }

  if (!isPostSlug(slug)) return json({ error: 'invalid post slug' }, 400)
  if (method === 'DELETE') {
    await kvDeleteKey(kv, postKey(slug))
    return json({ ok: true, key: postKey(slug), deleted: true })
  }
  if (method !== 'PUT') return json({ error: 'method not allowed' }, 405)

  const body = await readJsonBody(context)
  if (body.error) return json({ error: body.error }, body.status)
  const entry = body.value
  if (!entry || entry.slug !== slug || typeof entry.content !== 'string' || typeof entry.title !== 'string') {
    return json({ error: 'invalid post' }, 400)
  }
  await kvPutText(kv, postKey(slug), JSON.stringify({ updatedAt: Date.now(), body: body.text }))
  return json({ ok: true, key: postKey(slug), bytes: new TextEncoder().encode(body.text).length })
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

async function probeSourceKV(context, source, directBinding, readKey, shouldRead) {
  const bindingName = context.env?.[`${source.toUpperCase()}_KV_BINDING`] || SOURCE_KV_BINDINGS[source]
  const resolvedBinding = sourceKV(context, source)
  const directBound = typeof directBinding?.get === 'function'
  const binding = directBound ? directBinding : resolvedBinding
  const standardName = SOURCE_KV_BINDINGS[source]
  const report = {
    bindingName,
    bound: !!binding,
    methods: binding ? ['get', 'put', 'set', 'delete', 'list'].filter((name) => typeof binding[name] === 'function') : [],
    directGlobalBound: directBound,
    globalThisBound: typeof globalThis[standardName]?.get === 'function',
    envBound: typeof context.env?.[standardName]?.get === 'function',
    resolvedBound: !!resolvedBinding,
  }
  if (directBound && shouldRead) {
    try {
      report.directRead = (await directBinding.get(readKey)) == null ? 'miss' : 'hit'
    } catch {
      report.directRead = 'error'
    }
  }
  return report
}

async function probe(context, url) {
  const envName = (context.env && (context.env.EDGE_MEDIA_KV_BINDING || context.env.EDGE_SHELF_KV_BINDING)) || 'MEDIA_KV'
  const kv = resolveKV(context, envName)
  const shouldRead = url.searchParams.get('read') === '1'
  // Makers may inject globals as identifiers without adding them to globalThis.
  const [say, workouts] = await Promise.all([
    probeSourceKV(context, 'say', typeof SAY_KV === 'undefined' ? undefined : SAY_KV, 'say/snapshot', shouldRead),
    probeSourceKV(context, 'workouts', typeof WORKOUTS_KV === 'undefined' ? undefined : WORKOUTS_KV, 'workouts/snapshot', shouldRead),
  ])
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
    posts: (() => {
      const postsBinding = postsKV(context)
      const bindingName = (context.env && context.env.EDGE_POSTS_KV_BINDING) || 'POSTS_KV'
      return {
        bindingName,
        bound: !!postsBinding,
        // 只看有没有配，不回显 token 本身。
        writeConfigured: !!((context.env && context.env.EDGE_POSTS_TOKEN)),
        methods: postsBinding
          ? ['get', 'put', 'set', 'delete', 'list'].filter((name) => typeof postsBinding[name] === 'function')
          : [],
      }
    })(),
    say,
    workouts,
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
  if (source === 'media' && parts.length === 6 && parts[3] === 'v1' && parts[4] === 'media' &&
      (request.method === 'GET' || request.method === 'HEAD')) {
    return serveMedia(context, parts[2], parts[5])
  }
  if (source === 'shelf' && rest.join('/') === 'v1/snapshot' && request.method === 'GET') {
    return (await serveShelf(context, rest)).response
  }

  if (source === 'posts') {
    const path = rest.join('/')
    const readable = request.method === 'GET' || request.method === 'HEAD'
    if (readable && path === 'v1/index') return servePostsIndex(context)
    if (readable && path === 'v1/snapshot') return servePostsSnapshot(context)
    if (readable && rest[0] === 'v1' && rest[1] === 'post' && rest.length === 3) {
      let slug = rest[2]
      try {
        slug = decodeURIComponent(slug)
      } catch {
        return json({ error: 'invalid post slug' }, 400)
      }
      return servePostsPost(context, slug)
    }
    if (rest[0] === 'admin') {
      if (path === 'admin/index') return handlePostsAdmin(context, request.method, 'index', '')
      if (rest[1] === 'post' && rest.length === 3) {
        let slug = rest[2]
        try {
          slug = decodeURIComponent(slug)
        } catch {
          return json({ error: 'invalid post slug' }, 400)
        }
        return handlePostsAdmin(context, request.method, 'post', slug)
      }
      return json({ error: 'unknown admin route' }, 404)
    }
  }

  if ((source === 'say' || source === 'workouts') && (request.method === 'GET' || request.method === 'HEAD') && rest[0] === 'v1') {
    return serveSourceKV(context, source, rest)
  }

  const target = SOURCES[source]
  if (!target) return json({ error: 'unknown source', sources: Object.keys(SOURCES) }, 404)
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'read only proxy; write directly to the worker' }, 405)
  }
  return proxySource(context, source, rest)
}
