import { getStore } from '@edgeone/pages-blob'
import { after } from 'next/server'
import { validThumbDimensions, THUMB_CACHE_CONTROL, THUMB_MAX_BYTES, THUMB_STORE, parseThumbPath, thumbSourceUrl, thumbVariantUrl } from '@/lib/thumbs.mjs'

// Blob 只有 Node SDK；路由必须跑在 Node 运行时，不能是 edge。
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function store() {
  return getStore({ name: THUMB_STORE })
}

/** Blob SDK 在空命名空间上会挂住不返回，给它一个上限，超时就当没命中。 */
async function withDeadline<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`blob deadline ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function authorized(request: Request) {
  const token = process.env.THUMBS_TOKEN
  return !!token && request.headers.get('authorization') === `Bearer ${token}`
}

function keyFrom(params: Promise<{ key: string[] }>) {
  return params.then((value) => parseThumbPath(value.key))
}

export async function GET(_request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const parsed = await keyFrom(params)
  if (!parsed) return new Response('Not found', { status: 404 })

  const say = /^(640|1200)\/say\/[a-f0-9]{64}\.webp$/.test(parsed.key)
  const autoFill = say && process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1'
  const id = Number(autoFill) + ':' + parsed.key
  let pending = reads.get(id)
  if (!pending) {
    pending = loadThumb(parsed, autoFill).finally(() => reads.delete(id))
    reads.set(id, pending)
  }
  const result = await pending
  if (!result) {
    const variant = thumbVariantUrl(parsed.key)
    if (variant && !say) return new Response(null, { status: 302, headers: { Location: variant, 'Cache-Control': 'no-store' } })
    const fallback = thumbSourceUrl(parsed.key)
    return fallback
      ? new Response(null, { status: 302, headers: { Location: fallback, 'Cache-Control': 'no-store' } })
      : new Response('Not found', { status: 404 })
  }

  return new Response(result.body, {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': result.resized ? 'public, max-age=300' : THUMB_CACHE_CONTROL,
      'X-Thumb': result.resized ? 'resized' : 'blob',
    },
  })
}

// Share bytes, never a consumable Response or a completed cache entry.
const reads = new Map<string, ReturnType<typeof loadThumb>>()

async function loadThumb(parsed: { key: string }, autoFill: boolean) {
  let blob: Blob | null = null
  try {
    blob = await withDeadline(store().get(parsed.key, { type: 'blob' }), autoFill ? 900 : 2500)
  } catch {
    blob = null
  }

  if (!blob || blob.size > THUMB_MAX_BYTES) {
    // 先交给已有 WebP 变体；变体不存在时才回原图，避免慢回退。
    const variant = thumbVariantUrl(parsed.key)
    if (variant && autoFill) {
      // Fetch only our fixed, content-addressed WebP variant. Public requests
      // never supply the bytes to write or select an arbitrary upstream.
      try {
        const response = await fetch(variant, {
          headers: { Accept: 'image/webp' }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4000),
        })
        if (response.status === 200 && response.headers.get('content-type')?.split(';')[0] === 'image/webp') {
          const bytes = await readThumb(response)
          if (bytes && validThumbDimensions(bytes)) {
            const body = bytes.buffer
            after(async () => {
              try {
                await withDeadline(store().set(parsed.key, body, { cacheControl: THUMB_CACHE_CONTROL }), 10000)
              } catch { console.warn('Say thumbnail Blob write failed') }
            })
            return { body, resized: true }
          }
        } else void response.body?.cancel().catch(() => {})
      } catch { /* A missing variant must not break the preview. */ }
    }
    return null
  }
  return { body: blob, resized: false }
}

// Bound retained memory even for many tiny chunks. Cancellation can itself stall.
async function readThumb(input: Request | Response) {
  const reader = input.body?.getReader()
  if (!reader) return new Uint8Array(0)
  let complete = false
  let expired = false
  const timer = setTimeout(() => {
    expired = true
    void reader.cancel().catch(() => {})
  }, 15000)
  try {
    if (Number(input.headers.get('content-length')) > THUMB_MAX_BYTES) return null
    const buffer = new Uint8Array(THUMB_MAX_BYTES)
    let length = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (expired) throw new Error('thumb body timeout')
      if (done) {
        complete = true
        return buffer.slice(0, length)
      }
      if (length + value.byteLength > buffer.length) return null
      buffer.set(value, length)
      length += value.byteLength
    }
  } finally {
    clearTimeout(timer)
    if (!complete && !expired) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

/** ECS 发布时逐张推：PUT /thumbs/<width>/<key>，Body 是 WebP 字节。 */
export async function PUT(request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const parsed = await keyFrom(params)
  if (!parsed) return new Response('Not found', { status: 404 })
  if (!process.env.THUMBS_TOKEN) return Response.json({ error: 'THUMBS_TOKEN not configured' }, { status: 503 })
  if (!authorized(request)) return Response.json({ error: 'unauthorized' }, { status: 401 })

  let bytes
  try {
    bytes = await readThumb(request)
  } catch {
    return Response.json({ error: 'body read failed' }, { status: 408 })
  }
  if (!bytes) return Response.json({ error: 'thumb exceeds 1 MB' }, { status: 413 })
  if (bytes.byteLength === 0) return Response.json({ error: 'empty body' }, { status: 400 })
  if (!validThumbDimensions(bytes)) return Response.json({ error: 'invalid WebP dimensions' }, { status: 400 })

  try {
    await withDeadline(store().set(parsed.key, bytes.buffer, { cacheControl: THUMB_CACHE_CONTROL }), 15000)
  } catch (error) {
    return Response.json({ error: String((error as Error)?.message ?? error) }, { status: 504 })
  }
  return Response.json({ ok: true, key: parsed.key, bytes: bytes.byteLength })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const parsed = await keyFrom(params)
  if (!parsed) return new Response('Not found', { status: 404 })
  if (!authorized(request)) return Response.json({ error: 'unauthorized' }, { status: 401 })

  try {
    await withDeadline(store().delete(parsed.key), 15000)
  } catch {
    return Response.json({ error: 'Blob delete failed' }, { status: 504 })
  }
  return Response.json({ ok: true, key: parsed.key, deleted: true })
}
