import {
  MAX_SAY_IMAGE_BYTES, MAX_SAY_SNAPSHOT_BYTES, SAY_DIGEST, SAY_MEDIA_PATH, SAY_SNAPSHOT_PATH,
  parseSaySnapshot, sayImageType, sayMediaIds,
} from '../../lib/say-contract.mjs'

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

async function readLimited(request, limit) {
  const size = Number(request.headers.get('Content-Length'))
  if (size > limit) return null
  const stream = request.body?.getReader()
  if (!stream) return null
  const chunks = []
  let length = 0
  for (;;) {
    const { done, value } = await stream.read()
    if (done) break
    length += value.byteLength
    if (length > limit) {
      await stream.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function readActive(bucket) {
  const object = await bucket.get(ACTIVE)
  if (!object) return null
  const snapshot = parseSaySnapshot(await object.json())
  if (!snapshot) throw new Error('Invalid stored snapshot')
  return { snapshot, etag: object.etag }
}

async function uploadMedia(request, bucket, id) {
  const bytes = await readLimited(request, MAX_SAY_IMAGE_BYTES)
  if (!bytes) return error(413, 'Image too large or missing')
  const type = sayImageType(bytes)
  if (!type || await digest(bytes) !== id) return error(422, 'Invalid image or digest')
  await bucket.put(`media/${id}`, bytes, {
    onlyIf: { etagDoesNotMatch: '*' },
    httpMetadata: { contentType: type },
  })
  return json({ image: id })
}

async function publishSnapshot(request, bucket) {
  const bytes = await readLimited(request, MAX_SAY_SNAPSHOT_BYTES)
  if (!bytes) return error(413, 'Snapshot too large or missing')
  let snapshot
  try { snapshot = parseSaySnapshot(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))) } catch {}
  if (!snapshot || await digest(encode.encode(JSON.stringify(snapshot.entries))) !== snapshot.revision) {
    return error(422, 'Invalid or incomplete snapshot')
  }
  const active = await readActive(bucket)
  if (active?.snapshot.revision === snapshot.revision) return json({ revision: snapshot.revision })
  const expected = active ? request.headers.get('If-Match') : request.headers.get('If-None-Match')
  if (expected !== (active ? `"${active.snapshot.revision}"` : '*')) {
    return error(412, 'Active revision changed')
  }
  const alreadyActive = active ? sayMediaIds(active.snapshot) : new Set()
  const incoming = [...sayMediaIds(snapshot)].filter((id) => !alreadyActive.has(id))
  // Bound fan-out on large batches without treating a missing object as an empty publication.
  for (let index = 0; index < incoming.length; index += 6) {
    const objects = await Promise.all(incoming.slice(index, index + 6).map((id) => bucket.head(`media/${id}`)))
    if (objects.some((object) => !object)) return error(422, 'Snapshot has missing media')
  }
  const stored = await bucket.put(ACTIVE, JSON.stringify(snapshot), {
    onlyIf: active ? { etagMatches: active.etag } : { etagDoesNotMatch: '*' },
    httpMetadata: { contentType: 'application/json' },
  })
  return stored ? json({ revision: snapshot.revision }) : error(412, 'Active revision changed')
}

const worker = {
  async fetch(request, env) {
    try {
      const { pathname } = new URL(request.url)
      const id = pathname.startsWith(SAY_MEDIA_PATH) ? pathname.slice(SAY_MEDIA_PATH.length) : ''
      const media = SAY_DIGEST.test(id)
      if (pathname !== SAY_SNAPSHOT_PATH && !media) return error(404, 'Not found')
      if (request.method === 'PUT') {
        if (!await authorized(request, env.SAY_PUBLISH_TOKEN)) return error(401, 'Unauthorized')
        return await (media ? uploadMedia(request, env.SAY_BUCKET, id) : publishSnapshot(request, env.SAY_BUCKET))
      }
      if (request.method !== 'GET') return error(405, 'Method not allowed')
      const active = await readActive(env.SAY_BUCKET)
      if (!active) return error(404, 'No active snapshot')
      if (!media) return json(active.snapshot, 200, { ETag: `"${active.snapshot.revision}"` })
      if (!active.snapshot.entries.some((entry) => entry.parts.some((part) => part.image === id))) {
        return error(404, 'Not found')
      }
      const object = await env.SAY_BUCKET.get(`media/${id}`)
      if (!object) return error(503, 'Image unavailable')
      return new Response(object.body, {
        headers: { ...headers, 'Content-Type': object.httpMetadata.contentType, 'Content-Length': String(object.size) },
      })
    } catch {
      return error(503, 'Say storage unavailable')
    }
  },
}

export default worker
