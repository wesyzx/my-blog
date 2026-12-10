import { readLimited } from '../lib/read-limited.mjs'

const ACTIVE = 'snapshot.json'
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
const encode = new TextEncoder()

function json(data, status = 200, extra = {}) {
  return Response.json(data, { status, headers: { ...headers, ...extra } })
}

const error = (status, message) => json({ error: message }, status)
const digest = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  (byte) => byte.toString(16).padStart(2, '0')).join('')

async function authorized(request, secret) {
  const provided = request.headers.get('Authorization')
  if (!secret || !provided?.startsWith('Bearer ')) return false
  const [left, right] = await Promise.all([digest(encode.encode(provided.slice(7))), digest(encode.encode(secret))])
  let difference = 0
  for (let i = 0; i < left.length; i += 1) difference |= left.charCodeAt(i) ^ right.charCodeAt(i)
  return difference === 0
}

export function snapshotWorker({
  bucketBinding, tokenBinding, snapshotPath, mediaPath, digestPattern, snapshotLimit, mediaLimit,
  parseSnapshot, mediaIds, mediaType, storageError, verifyMedia, mediaHeaders = () => ({}),
  // 修订号默认对 entries 求摘要；书架这类用 items 的快照通过这个选项覆写。
  revisionPayload = (/** @type {any} */ snapshot) => snapshot.entries,
}) {
  async function readActive(bucket) {
    const object = await bucket.get(ACTIVE)
    if (!object) return null
    const snapshot = parseSnapshot(await object.json())
    if (!snapshot) throw new Error('Invalid stored snapshot')
    return { snapshot, etag: object.etag }
  }

  async function uploadMedia(request, bucket, id) {
    const bytes = await readLimited(request, mediaLimit)
    if (!bytes) return error(413, 'Media too large or missing')
    const type = mediaType(bytes)
    if (!type || await digest(bytes) !== id) return error(422, 'Invalid media or digest')
    await bucket.put(`media/${id}`, bytes, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: type },
    })
    return json({ image: id })
  }

  async function publishSnapshot(request, bucket) {
    const bytes = await readLimited(request, snapshotLimit)
    if (!bytes) return error(413, 'Snapshot too large or missing')
    let snapshot
    try { snapshot = parseSnapshot(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))) } catch {}
    if (!snapshot || await digest(encode.encode(JSON.stringify(revisionPayload(snapshot)))) !== snapshot.revision) {
      return error(422, 'Invalid or incomplete snapshot')
    }
    const active = await readActive(bucket)
    if (active?.snapshot.revision === snapshot.revision) return json({ revision: snapshot.revision })
    const expected = active ? request.headers.get('If-Match') : request.headers.get('If-None-Match')
    if (expected !== (active ? `"${active.snapshot.revision}"` : '*')) {
      return error(412, 'Active revision changed')
    }

    if (verifyMedia) {
      if (!await verifyMedia(snapshot, bucket)) return error(422, 'Snapshot has missing or invalid media')
    } else {
      const alreadyActive = active ? mediaIds(active.snapshot) : new Set()
      const incoming = [...mediaIds(snapshot)].filter((id) => !alreadyActive.has(id))
      for (let index = 0; index < incoming.length; index += 6) {
        const objects = await Promise.all(incoming.slice(index, index + 6).map((id) => bucket.head(`media/${id}`)))
        if (objects.some((object) => !object)) return error(422, 'Snapshot has missing media')
      }
    }

    const stored = await bucket.put(ACTIVE, JSON.stringify(snapshot), {
      onlyIf: active ? { etagMatches: active.etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    })
    return stored ? json({ revision: snapshot.revision }) : error(412, 'Active revision changed')
  }

  return {
    async fetch(request, env) {
      try {
        const { pathname } = new URL(request.url)
        const id = pathname.startsWith(mediaPath) ? pathname.slice(mediaPath.length) : ''
        const media = id.length === 64 && digestPattern.test(id)
        if (pathname !== snapshotPath && !media) return error(404, 'Not found')
        const bucket = Array.isArray(bucketBinding) ? bucketBinding.map((name) => env[name]).find(Boolean) : env[bucketBinding]
        if (request.method === 'PUT') {
          if (!await authorized(request, env[tokenBinding])) return error(401, 'Unauthorized')
          return await (media ? uploadMedia(request, bucket, id) : publishSnapshot(request, bucket))
        }
        if (request.method !== 'GET') return error(405, 'Method not allowed')
        const active = await readActive(bucket)
        if (!active) return error(404, 'No active snapshot')
        if (!media) return json(active.snapshot, 200, { ETag: `"${active.snapshot.revision}"` })
        if (!mediaIds(active.snapshot).has(id)) return error(404, 'Not found')
        const object = await bucket.get(`media/${id}`)
        if (!object) return error(503, 'Media unavailable')
        const type = object.httpMetadata.contentType
        return new Response(object.body, {
          headers: { ...headers, 'Content-Type': type, 'Content-Length': String(object.size), ...mediaHeaders(type) },
        })
      } catch {
        return error(503, storageError)
      }
    },
  }
}
