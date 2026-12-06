import { albumRevision, galleryManifestRevision } from '../../../lib/publication-revision.mjs'
import { r2ObjectStem } from '../../../lib/r2-media.mjs'
import { handleDirectVideoUpload } from './gallery-video-direct.js'

const IMAGE_EXTENSION = /\.(?:gif|heic|heif|jpe?g|png|svg|webp)$/i
const VIDEO_EXTENSION = /\.(?:m4v|mov|mp4|webm)$/i
const STATIC_ASSET_PATH = /^\/(?:favicon\.ico|robots\.txt)$/i
const PUBLIC_PREFIX = '/webp/'
const SOURCE_EXTENSIONS = ['.webp', '.jpg', '.jpeg', '.png', '.gif', '.heic', '.heif', '.svg']

// The site's older image loader appends `?imageMogr2/thumbnail/{w}x/quality/{q}`.
// Parsing it keeps existing links working; new links use the versioned route.
const THUMBNAIL = /(?:^|\/)thumbnail\/(\d+)x(?!\d)/i
const QUALITY = /(?:^|\/)quality\/(\d{1,3})(?!\d)/i
const MAX_WIDTH = 2400
const FULL_WIDTH = 3840
const DEFAULT_QUALITY = 82

// Next.js emits imageSizes {32..384} and deviceSizes {640..3840}. Snapping a
// requested width onto this ladder bounds one image to a dozen transformations
// instead of the 2,400 an arbitrary `thumbnail/NNNx` would allow.
const WIDTH_LADDER = [32, 48, 64, 96, 128, 256, 384, 640, 750, 828, 1080, 1200, 1920, 2048, MAX_WIDTH]
const QUALITY_LADDER = [60, 70, 75, 80, 82, 90]

// `/webp/v2/{preset}/{width}/{focus}/blog/obsidian/{key}`
const V2_ROUTE = /^\/webp\/v2\/([^/]+)\/(\d+)\/([^/]+)\/blog\/obsidian\/(.+)$/
const V2_ORIGINAL_ROUTE = /^\/webp\/v2\/original\/blog\/obsidian\/(.+)$/
const INFO_ROUTE = /^\/webp\/v2\/info\/blog\/obsidian\/(.+)$/
// `/webp/posts/{width}/{sha256}.webp` —— 博文正文附件，图源在 blog-posts 桶。
// 附件本身就是内容寻址的，文件名就是哈希，不需要再做 key 规范化。
const POSTS_VARIANT_ROUTE = /^\/webp\/posts\/(\d+)\/([a-f0-9]{64})\.webp$/
const POSTS_MEDIA_PREFIX = 'media/'
const POSTS_MEDIA_ORIGIN = 'https://posts.215320.xyz/v1/media/'
const GALLERY_ALBUM_ROUTE = /^\/internal\/gallery\/albums\/([a-f0-9-]{36})\/(photos|videos|publish)$/
const GALLERY_ADMIN_ROUTE = /^\/internal\/gallery\/albums\/([a-f0-9-]{36})$/
const GALLERY_ADMIN_PATH = '/internal/gallery/admin'
const GALLERY_MANIFEST_PATH = '/webp/gallery-manifest'
const GALLERY_MANIFEST_READ_CONCURRENCY = 6
const GALLERY_R2_CLEANUP_PATH = '/internal/gallery/r2-cleanup'
const R2_CLEANUP_MIN_GRACE_DAYS = 15
const PRESETS = {
  fit: { ratio: null },
  full: { ratio: null },
  square: { ratio: 1 },
  landscape: { ratio: 4 / 3 },
  wide: { ratio: 16 / 9 },
  cover: { ratio: 3 },
  banner: { ratio: 2 },
  content: { ratio: 16 / 10 },
}
// `auto` picks a saliency focal point, `face` frames detected faces, `top`
// keeps headroom that center-cropping a portrait would cut off.
const FOCUS = new Set(['auto', 'center', 'top', 'face'])
const SVG_TYPE = 'image/svg+xml'
// Cloudflare Images supports HEIC/HEIF on Enterprise plans. The iPhone
// Shortcut converts to JPEG for standard plans, while accepting HEIC here also
// lets Enterprise users upload it without rebuilding the Shortcut.
const GALLERY_IMAGE_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
])
const GALLERY_VIDEO_TYPES = new Map([
  ['video/mp4', 'mp4'],
  ['video/quicktime', 'mov'],
  ['video/webm', 'webm'],
  ['video/x-m4v', 'm4v'],
])
// This is the Images binding's documented maximum input size.
const GALLERY_IMAGE_LIMIT = 20 * 1024 * 1024
// Workers requests top out at 100 MiB. Keeping videos within that boundary
// avoids buffering a larger upload in the Worker isolate.
const GALLERY_VIDEO_LIMIT = 100 * 1024 * 1024
const GALLERY_ALBUM_PREFIX = 'internal/gallery/albums/'
const GALLERY_PUBLIC_ORIGIN = 'https://img.guanyan.me/webp'
const GALLERY_VIDEO_PUBLIC_ORIGIN = 'https://img.guanyan.me/webp/video'
const GALLERY_VIDEO_ROUTE = /^\/webp\/video\/(blog\/obsidian\/.+)$/

function errorResponse(status, message, headers = {}) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}

function cleanText(value, maximum) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maximum)
}

function cleanDate(value) {
  if (value === undefined || value === null) return new Date().toISOString().slice(0, 10)
  if (typeof value !== 'string') return null
  const date = value.trim()
  if (!date) return new Date().toISOString().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const parsed = new Date(`${date}T00:00:00.000Z`)
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null
}

function uniqueAlbumSlug(title, requested, used) {
  const preferred = requested || title.normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/g, '') || 'album'
  let slug = preferred
  for (let suffix = 2; used.has(slug); suffix += 1) slug = `${preferred}-${suffix}`
  return slug
}

function metadataBucket(env) { return env.METADATA_BUCKET || env.IMAGES_BUCKET }

/**
 * Older gallery records used a `{src,width,height}` shape for every item.
 * Treating a missing kind as an image keeps those albums readable while all
 * new records carry an explicit media type.
 */
function normalizeGalleryMedia(media, index = 0) {
  if (!media || typeof media.src !== 'string') return null
  const width = Number(media.width)
  const height = Number(media.height)
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) return null
  const kind = media.kind === 'video' ? 'video' : 'image'
  const normalized = {
    kind,
    src: media.src,
    width,
    height,
    order: Number.isInteger(media.order) ? media.order : index,
  }
  if (kind === 'video') {
    const duration = Number(media.duration)
    if (Number.isFinite(duration) && duration > 0) normalized.duration = duration
    if (typeof media.poster === 'string' && media.poster) normalized.poster = media.poster
    if (typeof media.mimeType === 'string' && media.mimeType) normalized.mimeType = media.mimeType
  }
  return normalized
}

function firstImageSource(album) {
  return album.images
    .map((media, index) => normalizeGalleryMedia(media, index))
    .find((media) => media?.kind === 'image')?.src || ''
}

function sameSecret(actual, expected) {
  if (!actual || !expected || actual.length !== expected.length) return false
  let difference = 0
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index)
  }
  return difference === 0
}

function galleryAuthorized(request, env) {
  const authorization = request.headers.get('authorization') || ''
  return authorization.startsWith('Bearer ')
    && sameSecret(authorization.slice('Bearer '.length), env.GALLERY_UPLOAD_TOKEN || '')
}

function albumKey(id) {
  return `${GALLERY_ALBUM_PREFIX}${id}.json`
}

async function readAlbum(env, id) {
  const object = await metadataBucket(env).get(albumKey(id))
  if (!object?.body) return null
  try {
    return JSON.parse(await new Response(object.body).text())
  } catch {
    return null
  }
}

async function writeAlbum(env, album) {
  album.updatedAt = new Date().toISOString()
  await metadataBucket(env).put(albumKey(album.id), JSON.stringify(album), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  })
}

async function listGalleryAlbums(env) {
  const entries = []
  let cursor
  do {
    const page = await metadataBucket(env).list({
      prefix: GALLERY_ALBUM_PREFIX,
      ...(cursor ? { cursor } : {}),
    })
    entries.push(...(page.objects || []))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return entries
}

async function listGalleryAlbumRecords(env) {
  const albums = []
  for (const entry of await listGalleryAlbums(env)) {
    const album = await readAlbum(env, entry.key.slice(GALLERY_ALBUM_PREFIX.length, -'.json'.length))
    if (album?.id && album.slug && album.title && Array.isArray(album.images)) albums.push(album)
  }
  return albums.sort((left, right) =>
    (right.date || '').localeCompare(left.date || '')
    || (right.createdAt || '').localeCompare(left.createdAt || '')
    || left.slug.localeCompare(right.slug))
}

async function listGalleryAlbumsForAdmin(env) {
  const albums = await listGalleryAlbumRecords(env)
  return jsonResponse({
    albums: albums.map((album) => ({
      id: album.id,
      slug: album.slug,
      aliases: album.aliases || [],
      title: album.title,
      date: album.date,
      category: album.category || '日常',
      published: album.published === true,
      mediaCount: album.images.length,
      photoCount: album.images.length,
      cover: firstImageSource(album),
      images: album.images.map(normalizeGalleryMedia).filter(Boolean),
      createdAt: album.createdAt,
      updatedAt: album.updatedAt,
    })),
  })
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function createGalleryAlbum(request, env) {
  if (request.method !== 'POST') return errorResponse(405, 'Method not allowed', { allow: 'POST' })
  let metadata
  try {
    metadata = await request.json()
  } catch {
    return errorResponse(400, 'Invalid album metadata')
  }

  const title = cleanText(metadata?.title, 120)
  if (!title) return errorResponse(400, 'Album title is required')
  const requestedSlug = cleanText(metadata?.slug, 80).toLowerCase()
  if (requestedSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(requestedSlug)) {
    return errorResponse(400, 'Use lowercase English words or numbers separated by hyphens for the album link')
  }
  if (requestedSlug.length > 64) return errorResponse(400, 'Album link is too long')
  const date = cleanDate(metadata?.date)
  if (!date) return errorResponse(400, 'Photo date must be a valid YYYY-MM-DD date')
  const id = crypto.randomUUID()
  const used = new Set()
  for (const entry of await listGalleryAlbums(env)) {
    const existing = await readAlbum(env, entry.key.slice(GALLERY_ALBUM_PREFIX.length, -'.json'.length))
    if (existing?.slug) used.add(existing.slug)
    for (const alias of existing?.aliases || []) used.add(alias)
  }
  const album = {
    id,
    slug: uniqueAlbumSlug(title, requestedSlug, used),
    title,
    date,
    category: cleanText(metadata?.category, 40) || '日常',
    excerpt: cleanText(metadata?.excerpt, 500),
    createdAt: new Date().toISOString(),
    published: false,
    images: [],
  }
  await writeAlbum(env, album)
  return jsonResponse({ ok: true, albumId: id, slug: album.slug })
}

async function uploadGalleryPhoto(request, env, id) {
  if (request.method !== 'POST') return errorResponse(405, 'Method not allowed', { allow: 'POST' })
  const album = await readAlbum(env, id)
  if (!album) return errorResponse(404, 'Album not found')
  if (album.published === true) return errorResponse(409, 'Published albums are immutable')
  if (album.images.length >= 100) return errorResponse(413, 'Album photo limit reached')

  const contentType = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (!GALLERY_IMAGE_TYPES.has(contentType)) return errorResponse(415, 'Unsupported photo format')
  const declaredLength = Number(request.headers.get('content-length'))
  if (declaredLength > GALLERY_IMAGE_LIMIT) return errorResponse(413, 'Photo is too large')

  const buffer = await request.arrayBuffer()
  if (!buffer.byteLength) return errorResponse(400, 'Photo body is empty')
  if (buffer.byteLength > GALLERY_IMAGE_LIMIT) return errorResponse(413, 'Photo is too large')

  const hash = await sha256Hex(buffer)
  const duplicate = album.images.find((image) => image.hash === hash)
  if (duplicate) {
    const publicImage = normalizeGalleryMedia(duplicate, duplicate.order)
    return jsonResponse({ ok: true, duplicate: true, image: publicImage })
  }

  let info
  try {
    info = await env.IMAGES.info(buffer)
  } catch {
    return errorResponse(415, 'Photo could not be decoded')
  }
  if (!info?.width || !info?.height) return errorResponse(415, 'Photo dimensions are unavailable')

  const extension = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic',
    'image/heif': 'heif',
  }[contentType]
  const [year, month] = album.date.split('-')
  const order = String(album.images.length + 1).padStart(3, '0')
  const objectKey = `blog/obsidian/${year}/${month}/${album.date}-${album.id}-${order}.${extension}`
  await env.IMAGES_BUCKET.put(objectKey, buffer, {
    httpMetadata: { contentType },
  })

  const publicStem = objectKey.replace(/\.[^.]+$/, '')
  const image = {
    kind: 'image',
    src: `${GALLERY_PUBLIC_ORIGIN}/${publicStem}.webp`,
    width: info.width,
    height: info.height,
    order: album.images.length,
    hash,
  }
  album.images.push(image)
  await writeAlbum(env, album)
  const publicImage = normalizeGalleryMedia(image, image.order)
  return jsonResponse({ ok: true, duplicate: false, image: publicImage })
}

function isoBox(buffer, offset, limit) {
  if (offset + 8 > limit) return null
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  let size = view.getUint32(offset)
  let headerSize = 8
  if (size === 1) {
    if (offset + 16 > limit) return null
    const high = view.getUint32(offset + 8)
    const low = view.getUint32(offset + 12)
    size = high * 2 ** 32 + low
    headerSize = 16
  } else if (size === 0) {
    size = limit - offset
  }
  if (size < headerSize || offset + size > limit) return null
  return {
    type: String.fromCharCode(
      buffer[offset + 4],
      buffer[offset + 5],
      buffer[offset + 6],
      buffer[offset + 7],
    ),
    bodyOffset: offset + headerSize,
    endOffset: offset + size,
  }
}

function forEachIsoBox(buffer, start, end, visit) {
  for (let offset = start; offset < end;) {
    const box = isoBox(buffer, offset, end)
    if (!box) return
    visit(box)
    offset = box.endOffset
  }
}

function trackHeaderDimensions(buffer, box) {
  if (box.bodyOffset + 84 > box.endOffset) return null
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const version = buffer[box.bodyOffset]
  const dimensionsOffset = box.bodyOffset + (version === 1 ? 88 : 76)
  if (dimensionsOffset + 8 > box.endOffset) return null
  const width = Math.round(view.getUint32(dimensionsOffset) / 65536)
  const height = Math.round(view.getUint32(dimensionsOffset + 4) / 65536)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  return { width, height }
}

/**
 * iPhone writes the displayed width and height into the QuickTime track header,
 * including for portrait clips. Read that small amount of container metadata
 * instead of assuming every upload without explicit headers is landscape.
 */
function videoTrackDimensions(buffer) {
  let dimensions = null
  forEachIsoBox(buffer, 0, buffer.byteLength, (box) => {
    if (box.type !== 'moov') return
    forEachIsoBox(buffer, box.bodyOffset, box.endOffset, (child) => {
      if (child.type !== 'trak') return
      forEachIsoBox(buffer, child.bodyOffset, child.endOffset, (trackBox) => {
        if (trackBox.type !== 'tkhd') return
        const candidate = trackHeaderDimensions(buffer, trackBox)
        if (candidate && (!dimensions || candidate.width * candidate.height > dimensions.width * dimensions.height)) {
          dimensions = candidate
        }
      })
    })
  })
  return dimensions
}

function videoDimensions(request, buffer) {
  const storedDimensions = videoTrackDimensions(new Uint8Array(buffer))
  if (storedDimensions) {
    return {
      width: Math.min(storedDimensions.width, 16384),
      height: Math.min(storedDimensions.height, 16384),
    }
  }
  const width = Number(request.headers.get('x-video-width'))
  const height = Number(request.headers.get('x-video-height'))
  if (Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0) {
    return { width: Math.min(width, 16384), height: Math.min(height, 16384) }
  }
  return request.headers.get('x-video-orientation') === 'portrait'
    ? { width: 1080, height: 1920 }
    : { width: 1920, height: 1080 }
}

async function uploadGalleryVideo(request, env, id) {
  if (request.method !== 'POST') return errorResponse(405, 'Method not allowed', { allow: 'POST' })
  const album = await readAlbum(env, id)
  if (!album) return errorResponse(404, 'Album not found')
  if (album.published === true) return errorResponse(409, 'Published albums are immutable')
  if (album.images.length >= 100) return errorResponse(413, 'Album media limit reached')

  const contentType = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  const extension = GALLERY_VIDEO_TYPES.get(contentType)
  if (!extension) return errorResponse(415, 'Unsupported video format')
  const declaredLength = Number(request.headers.get('content-length'))
  if (declaredLength > GALLERY_VIDEO_LIMIT) return errorResponse(413, 'Video is too large')

  const buffer = await request.arrayBuffer()
  if (!buffer.byteLength) return errorResponse(400, 'Video body is empty')
  if (buffer.byteLength > GALLERY_VIDEO_LIMIT) return errorResponse(413, 'Video is too large')

  const hash = await sha256Hex(buffer)
  const duplicate = album.images.find((media) => media.hash === hash)
  if (duplicate) {
    return jsonResponse({
      ok: true,
      duplicate: true,
      video: normalizeGalleryMedia(duplicate, duplicate.order),
    })
  }

  const [year, month] = album.date.split('-')
  const order = String(album.images.length + 1).padStart(3, '0')
  const objectKey = `blog/obsidian/${year}/${month}/${album.date}-${album.id}-${order}.${extension}`
  await env.IMAGES_BUCKET.put(objectKey, buffer, {
    httpMetadata: { contentType },
  })

  const dimensions = videoDimensions(request, buffer)
  const duration = Number(request.headers.get('x-video-duration'))
  const video = {
    kind: 'video',
    src: `${GALLERY_VIDEO_PUBLIC_ORIGIN}/${objectKey}`,
    width: dimensions.width,
    height: dimensions.height,
    order: album.images.length,
    hash,
    mimeType: contentType,
    ...(Number.isFinite(duration) && duration > 0 ? { duration } : {}),
  }
  album.images.push(video)
  await writeAlbum(env, album)
  return jsonResponse({
    ok: true,
    duplicate: false,
    video: normalizeGalleryMedia(video, video.order),
  })
}

async function publishGalleryAlbum(request, env, id) {
  if (request.method !== 'POST') return errorResponse(405, 'Method not allowed', { allow: 'POST' })
  const album = await readAlbum(env, id)
  if (!album) return errorResponse(404, 'Album not found')
  if (!album.images.length) return errorResponse(409, 'Album has no photos')
  const live = env.GALLERY_LIVE_PUBLICATION === '1'
  if (!live && !env.EDGEONE_DEPLOY_WEBHOOK) {
    return errorResponse(503, 'Gallery publish is not configured')
  }

  const wasPublished = album.published === true
  album.published = true
  delete album.deletionRequestedAt
  if (live) {
    album.deployment = { live: true, revision: await albumRevision(album) }
  }
  await writeAlbum(env, album)

  let response
  if (!live) {
    try {
      response = await fetch(env.EDGEONE_DEPLOY_WEBHOOK, { method: 'POST' })
    } catch {
      album.published = wasPublished
      await writeAlbum(env, album)
      return errorResponse(502, 'Deploy webhook request failed')
    }
    if (!response.ok) {
      album.published = wasPublished
      await writeAlbum(env, album)
      return errorResponse(502, `Deploy webhook failed with HTTP ${response.status}`)
    }
    album.deployment = { requestedAt: new Date().toISOString(), revision: await albumRevision(album) }
    await writeAlbum(env, album)
  }
  const statusUrl = `${new URL(request.url).origin}/webp/gallery-status/${id}`

  return jsonResponse({
    ok: true,
    albumId: id,
    slug: album.slug,
    photos: album.images.length,
    deployTriggered: !live,
    ...(response ? { deployStatus: response.status } : {}),
    stage: live ? 'manifest_updated' : 'build_requested',
    message: live ? '相册已提交，打开状态页确认上线。' : '相册已提交，网站构建已触发；打开状态页确认上线。',
    statusUrl,
    albumUrl: `https://guanyan.me/gallery/${encodeURIComponent(album.slug)}`,
    // Existing installed shortcuts open this field; route them through verification.
    url: statusUrl,
  })
}

async function deleteGalleryAlbum(request, env, id) {
  if (request.method !== 'DELETE') return errorResponse(405, 'Method not allowed', { allow: 'DELETE' })
  const album = await readAlbum(env, id)
  if (!album) return errorResponse(404, 'Album not found')

  const wasPublished = album.published === true
  const rebuild = wasPublished && env.GALLERY_LIVE_PUBLICATION !== '1'
  if (rebuild && !env.EDGEONE_DEPLOY_WEBHOOK) {
    return errorResponse(503, 'Gallery deployment is not configured')
  }

  // Hide a published album before asking EdgeOne to rebuild. If the webhook
  // fails, the record can be restored because its images have not been removed.
  if (wasPublished) {
    album.published = false
    album.deletionRequestedAt = new Date().toISOString()
    await writeAlbum(env, album)
  }
  if (rebuild) {
    let response
    try {
      response = await fetch(env.EDGEONE_DEPLOY_WEBHOOK, { method: 'POST' })
    } catch {
      delete album.deletionRequestedAt
      album.published = true
      await writeAlbum(env, album)
      return errorResponse(502, 'Deploy webhook request failed')
    }
    if (!response.ok) {
      delete album.deletionRequestedAt
      album.published = true
      await writeAlbum(env, album)
      return errorResponse(502, `Deploy webhook failed with HTTP ${response.status}`)
    }
  }

  const [year, month] = String(album.date || '').split('-')
  const prefix = year && month && album.date
    ? `blog/obsidian/${year}/${month}/${album.date}-${album.id}-`
    : ''
  if (!prefix) return errorResponse(409, 'Album media prefix is missing')
  const objectKeys = []
  let cursor
  do {
    const page = await env.IMAGES_BUCKET.list({
      prefix,
      ...(cursor ? { cursor } : {}),
    })
    objectKeys.push(...(page.objects || []).map((entry) => entry.key))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  for (const key of objectKeys) await env.IMAGES_BUCKET.delete(key)
  await metadataBucket(env).delete(albumKey(id))

  return jsonResponse({
    ok: true,
    albumId: id,
    slug: album.slug,
    deletedPhotos: objectKeys.length,
    deployTriggered: rebuild,
    message: rebuild ? '相册已删除，网站更新已触发。' : '相册已删除。',
  })
}

function protectedR2Stems(values) {
  const stems = new Set()
  if (!Array.isArray(values)) return stems
  for (const value of values.slice(0, 100_000)) {
    const stem = r2ObjectStem(value)
    if (stem) stems.add(stem)
  }
  return stems
}

async function protectUnclaimedAlbums(env, managedAlbumIds, protectedStems) {
  for (const entry of await listGalleryAlbums(env)) {
    const id = entry.key.slice(GALLERY_ALBUM_PREFIX.length, -'.json'.length)
    const album = await readAlbum(env, id)
    if (!album?.id || !Array.isArray(album.images)) {
      throw new Error('Gallery metadata cannot be verified safely')
    }
    if (managedAlbumIds.has(album.id)) continue
    for (const media of album.images) {
      const stem = r2ObjectStem(media?.src)
      if (stem) protectedStems.add(stem)
    }
  }
}

async function cleanupR2Objects(request, env) {
  if (request.method !== 'POST') return errorResponse(405, 'Method not allowed', { allow: 'POST' })
  let body
  try {
    body = await request.json()
  } catch {
    return errorResponse(400, 'Invalid cleanup request')
  }
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid cleanup request')

  const graceDays = body.graceDays === undefined ? R2_CLEANUP_MIN_GRACE_DAYS : Number(body.graceDays)
  if (!Number.isInteger(graceDays) || graceDays < R2_CLEANUP_MIN_GRACE_DAYS || graceDays > 3650) {
    return errorResponse(400, `Grace period must be between ${R2_CLEANUP_MIN_GRACE_DAYS} and 3650 days`)
  }
  const dryRun = body.dryRun !== false
  if (!dryRun && body.confirm !== 'delete-unreferenced-r2') {
    return errorResponse(400, 'Cleanup confirmation is required')
  }

  const protectedSources = body.protectedSources || body.protectedKeys || []
  if (!Array.isArray(protectedSources)) return errorResponse(400, 'Invalid protected media list')
  const managedAlbumIds = new Set(
    (Array.isArray(body.managedAlbumIds) ? body.managedAlbumIds : [])
      .filter((id) => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)),
  )
  const protectedStems = protectedR2Stems(protectedSources)

  // Albums that have not been claimed by an Obsidian note remain managed by
  // their R2 record, including private albums that are still uploading.
  await protectUnclaimedAlbums(env, managedAlbumIds, protectedStems)

  const objects = []
  let cursor
  do {
    const page = await env.IMAGES_BUCKET.list({
      prefix: 'blog/obsidian/',
      ...(cursor ? { cursor } : {}),
    })
    objects.push(...(page.objects || []))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)

  const cutoff = new Date(Date.now() - graceDays * 86_400_000)
  const candidates = []
  let protectedCount = 0
  let recentCount = 0
  for (const object of objects) {
    const stem = r2ObjectStem(object.key)
    if (!stem) continue
    if (protectedStems.has(stem)) {
      protectedCount += 1
      continue
    }
    const uploaded = object.uploaded instanceof Date ? object.uploaded : new Date(object.uploaded)
    if (!Number.isFinite(uploaded.valueOf()) || uploaded >= cutoff) {
      recentCount += 1
      continue
    }
    candidates.push({
      key: object.key,
      uploaded: uploaded.toISOString(),
      size: Number(object.size) || 0,
    })
  }

  let deleted = 0
  if (!dryRun) {
    for (let index = 0; index < candidates.length; index += 500) {
      await env.IMAGES_BUCKET.delete(candidates.slice(index, index + 500).map((item) => item.key))
      deleted += Math.min(500, candidates.length - index)
    }
  }

  return jsonResponse({
    ok: true,
    dryRun,
    graceDays,
    cutoff: cutoff.toISOString(),
    scanned: objects.length,
    protectedCount,
    recentCount,
    candidateCount: candidates.length,
    deleted,
    candidates: candidates.slice(0, 50),
  })
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
}

function galleryAdminPage() {
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>相册管理</title>
<style>
:root{color-scheme:light dark;--bg:#f8f7f4;--surface:#fff;--text:#242321;--muted:#76736d;--line:#dedbd4;--accent:#2f5d50;--danger:#a33b32;--danger-bg:#fff1ef}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{width:min(100% - 40px,960px);margin:0 auto;padding:56px 0 80px}header{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding-bottom:18px;border-bottom:1px solid var(--line)}h1{margin:0;font-size:30px;line-height:1.2}small,p{color:var(--muted)}header p{margin:8px 0 0}header a{color:inherit}.auth,.album{background:var(--surface);border:1px solid var(--line);border-radius:6px}.auth{margin:28px 0 20px;padding:20px}.auth label{display:block;margin-bottom:8px;font-weight:600}.auth-row{display:flex;gap:10px}.auth input{min-width:0;flex:1;height:42px;padding:0 12px;border:1px solid var(--line);border-radius:4px;background:transparent;color:inherit;font:inherit}button{height:42px;padding:0 16px;border:1px solid transparent;border-radius:4px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}button:disabled{cursor:wait;opacity:.55}.auth p{margin:10px 0 0;font-size:12px}#status{min-height:24px;margin:12px 0;color:var(--muted);font-size:13px}#list{display:grid;gap:12px}.album{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px;align-items:center;padding:18px 20px}.album h2{margin:0;font-size:18px}.album-meta{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:6px;color:var(--muted);font-size:12px}.state{display:inline-block;padding:2px 7px;border-radius:999px;background:#ece9e2;color:#5d5a54;font-size:11px}.state.published{background:#e7f1ec;color:var(--accent)}.album-actions{display:flex;align-items:center;gap:14px}.album-actions a{color:var(--accent);font-size:13px}.delete{border-color:#e6b7b1;background:transparent;color:var(--danger)}.delete:hover:not(:disabled){background:var(--danger-bg)}.empty{padding:40px 20px;text-align:center;border:1px dashed var(--line);border-radius:6px;color:var(--muted)}.success{color:var(--accent)}.error{color:var(--danger)}@media(prefers-color-scheme:dark){:root{--bg:#171816;--surface:#20211f;--text:#efeee9;--muted:#aaa69e;--line:#373833;--accent:#94c7b0;--danger:#ef9b91;--danger-bg:#3b2321}.auth button,.album-actions a{color:#171816}.state{background:#33342f;color:#c8c4bb}.state.published{background:#263d33;color:#b9dccb}}@media(max-width:640px){main{padding-top:32px}header{align-items:flex-start;flex-direction:column;gap:8px}.auth-row{align-items:stretch;flex-direction:column}.album{grid-template-columns:1fr}.album-actions{justify-content:space-between}}
</style>
<main>
<header><div><h1>相册管理</h1><p>查看并删除通过快捷指令上传的相册。</p></div><a href="https://guanyan.me/gallery">返回相册页 →</a></header>
<section class="auth">
<form id="auth-form"><label for="token">上传令牌</label><div class="auth-row"><input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="输入相册上传令牌" required><button type="submit">进入管理</button></div><p>令牌只保存在当前页面内存中，刷新后需重新输入。</p></form>
</section>
<div id="status" role="status" aria-live="polite">输入令牌后读取相册。</div>
<section id="list"></section>
</main>
<script>
let token = '';
const authForm = document.getElementById('auth-form');
const tokenInput = document.getElementById('token');
const status = document.getElementById('status');
const list = document.getElementById('list');

function setStatus(message, kind) {
  status.textContent = message;
  status.className = kind || '';
}

async function api(path, options) {
  const request = options || {};
  request.headers = Object.assign({}, request.headers, { Authorization: 'Bearer ' + token });
  const response = await fetch(path, request);
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    if (response.status === 401) {
      token = '';
      list.replaceChildren();
    }
    throw new Error(data.error || '请求失败（HTTP ' + response.status + '）');
  }
  return data;
}

function makeMeta(label, value) {
  const item = document.createElement('span');
  item.textContent = label + ' ' + value;
  return item;
}

function renderAlbums(albums) {
  list.replaceChildren();
  if (!albums.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '还没有通过快捷指令创建的相册。';
    list.append(empty);
    return;
  }

  for (const album of albums) {
    const article = document.createElement('article');
    article.className = 'album';
    const summary = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = album.title;
    const meta = document.createElement('div');
    meta.className = 'album-meta';
    const state = document.createElement('span');
    state.className = 'state' + (album.published ? ' published' : '');
    state.textContent = album.published ? '已发布' : '私密';
    const mediaCount = album.mediaCount ?? album.photoCount;
    meta.append(state, makeMeta('日期', album.date || '未知'), makeMeta('内容', String(mediaCount)), makeMeta('链接', '/' + album.slug));
    summary.append(title, meta);

    const actions = document.createElement('div');
    actions.className = 'album-actions';
    if (album.published) {
      const link = document.createElement('a');
      link.href = 'https://guanyan.me/gallery/' + encodeURIComponent(album.slug);
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = '查看相册';
      actions.append(link);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'delete';
    button.textContent = '删除';
    button.addEventListener('click', async () => {
      const prompt = '确定永久删除“' + album.title + '”及其 ' + mediaCount + ' 个图片或视频吗？'
        + (album.published ? '删除后会触发网站更新。' : '此操作无法撤销。');
      if (!window.confirm(prompt)) return;
      button.disabled = true;
      button.textContent = '正在删除…';
      setStatus(album.published ? '正在删除相册并触发网站更新…' : '正在删除私密相册…');
      try {
        const result = await api('/internal/gallery/albums/' + encodeURIComponent(album.id), { method: 'DELETE' });
        setStatus(result.message + ' 删除文件 ' + result.deletedPhotos + ' 个。', 'success');
        await loadAlbums(false);
      } catch (error) {
        button.disabled = false;
        button.textContent = '删除';
        setStatus(error.message, 'error');
      }
    });
    actions.append(button);
    article.append(summary, actions);
    list.append(article);
  }
}

async function loadAlbums(announce) {
  if (announce !== false) setStatus('正在读取相册…');
  try {
    const data = await api('/internal/gallery/albums');
    renderAlbums(data.albums || []);
    if (announce !== false) setStatus('已读取 ' + (data.albums || []).length + ' 个相册。');
  } catch (error) {
    if (announce !== false) setStatus(error.message, 'error');
    throw error;
  }
}

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  token = tokenInput.value.trim();
  if (!token) return;
  try {
    await loadAlbums();
  } catch {}
});
</script>
</html>`
}

function galleryAdminResponse(request) {
  if (request.method !== 'GET') return errorResponse(405, 'Method not allowed', { allow: 'GET' })
  return new Response(galleryAdminPage(), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  })
}

async function galleryPublicationStatus(request, env, id) {
  if (request.method !== 'GET') return errorResponse(405, 'Method not allowed', { allow: 'GET' })
  const album = await readAlbum(env, id)
  if (!album?.published || !album.images?.length) return errorResponse(404, 'Album not found')
  const url = new URL(request.url)
  const albumUrl = `https://guanyan.me/gallery/${encodeURIComponent(album.slug)}`
  const live = env.GALLERY_LIVE_PUBLICATION === '1' && album.deployment?.live === true
  if (url.searchParams.get('format') !== 'json') {
    const body = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>相册发布状态</title><style>body{font:16px/1.8 system-ui,sans-serif;background:#f8f7f4;color:#252525;margin:0;padding:64px 24px}main{max-width:520px;margin:auto}h1{font-size:28px}li{margin:12px 0}a{display:inline-block;margin-top:24px;color:inherit}[hidden]{display:none}small{color:#666}</style>
<main><small>相册发布</small><h1>${escapeHtml(album.title)}</h1><ol><li>相册已提交</li><li>${album.deployment?.requestedAt ? '网站构建已触发' : '正在核对网站发布状态'}</li><li id="status" role="status" aria-live="polite">正在检查页面是否更新…</li></ol>
<p id="detail">此页面会自动检查发布进度。</p><a id="view" href="${escapeHtml(albumUrl)}" hidden>查看相册 →</a><p><small>只有确认页面版本一致，才会显示“已上线”。</small></p></main>
<script>let attempts=0;async function check(){try{const response=await fetch(location.pathname+'?format=json',{cache:'no-store'});if(!response.ok)throw Error();const data=await response.json();if(data.stage==='site_updated'){document.getElementById('status').textContent='页面已更新，相册已上线';document.getElementById('detail').textContent='已核对相册页面与本次照片版本一致。';document.getElementById('view').hidden=false;return}document.getElementById('status').textContent='等待页面更新';document.getElementById('detail').textContent='相册已保存；尚未核实新版本上线。'}catch{document.getElementById('status').textContent='暂时无法核对上线状态，正在重试';}if(++attempts<120)setTimeout(check,10000);else document.getElementById('detail').textContent='仍未确认上线，请稍后刷新此页面。';}check();</script></html>`
    return new Response(body, { headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    } })
  }
  const revision = await albumRevision(album)
  let verified = false
  try {
    let ready = live
    if (!live) {
      const marker = await fetch(`https://guanyan.me/publish-status.json?_=${Date.now()}`, {
        cache: 'no-store', signal: AbortSignal.timeout(8000),
      })
      const status = marker.ok ? await marker.json() : null
      ready = status?.version === 1 && status.gallery_fresh === true
        && status.albums?.some((entry) => entry.id === id && entry.slug === album.slug && entry.revision === revision)
    }
    if (ready) {
      const page = await fetch(`${albumUrl}?_publication=${revision}`, {
        cache: 'no-store', signal: AbortSignal.timeout(8000),
      })
      verified = page.ok && (await page.text()).includes(`data-gallery-revision="${revision}"`)
    }
  } catch { /* Pending is honest when a build, cache, or network cannot be verified. */ }
  return jsonResponse({
    stage: verified ? 'site_updated' : live ? 'manifest_updated' : 'build_requested',
    submitted: true, buildTriggered: Boolean(album.deployment?.requestedAt),
    siteUpdated: verified, albumUrl,
    checkedAt: new Date().toISOString(),
  })
}

async function readPublicGalleryAlbum(bucket, key) {
  const object = await bucket.get(key)
  if (!object?.body) return null
  const body = await new Response(object.body).text()
  try {
    const album = JSON.parse(body)
    if (album?.published !== true || !album.id || !album.slug || !album.title
      || typeof album.date !== 'string' || !Array.isArray(album.images) || !album.images.length) return null
    return {
      id: album.id,
      slug: album.slug,
      aliases: album.aliases || [],
      title: album.title,
      date: album.date,
      category: album.category || '日常',
      excerpt: album.excerpt || '',
      cover: firstImageSource(album),
      images: album.images.slice()
        .sort((left, right) => left.order - right.order)
        .map(normalizeGalleryMedia)
        .filter(Boolean),
    }
  } catch {
    // One malformed stored record must not hide the rest of the albums.
    return null
  }
}

async function serveGalleryManifest(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return errorResponse(405, 'Method not allowed', { allow: 'GET, HEAD' })
  }
  const started = performance.now()
  const bucket = metadataBucket(env)
  const entries = await listGalleryAlbums(env)
  const albums = []
  // Stay within Workers' concurrent connection limit while avoiding one R2 round trip per album in series.
  for (let offset = 0; offset < entries.length; offset += GALLERY_MANIFEST_READ_CONCURRENCY) {
    const batch = entries.slice(offset, offset + GALLERY_MANIFEST_READ_CONCURRENCY)
    const records = await Promise.all(batch.map(({ key }) => readPublicGalleryAlbum(bucket, key)))
    albums.push(...records.filter(Boolean))
  }
  albums.sort((left, right) => right.date.localeCompare(left.date) || left.slug.localeCompare(right.slug))
  const revision = await galleryManifestRevision(albums)
  const body = JSON.stringify({ version: 1, revision, albums, updatedAt: new Date().toISOString() })
  return new Response(request.method === 'HEAD' ? null : body, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'server-timing': `gallery_manifest;dur=${Math.round(performance.now() - started)}`,
    },
  })
}

/**
 * Preserve the deployed negotiation contract, respecting explicit q=0 over a
 * wildcard. The Images binding itself accepts raw bytes and a fixed format;
 * this negotiation is our compatibility policy, not an encoder requirement.
 */
function acceptsWebp(request) {
  const ranges = (request.headers.get('accept') || '').toLowerCase().split(',')
    .map((range) => {
      const [type, ...parameters] = range.trim().split(';')
      const quality = parameters.map((part) => part.trim()).find((part) => part.startsWith('q='))
      const q = quality === undefined ? 1 : Number(quality.slice(2))
      return { type: type.trim(), q: Number.isFinite(q) && q >= 0 && q <= 1 ? q : 0 }
    })
  const exact = ranges.filter((range) => range.type === 'image/webp')
  const matches = exact.length ? exact : ranges.filter((range) => range.type === 'image/*')
  return matches.some((range) => range.q > 0)
}

function snapWidth(requested, maximum = MAX_WIDTH) {
  if (!Number.isFinite(requested) || requested <= 0) return maximum
  const steps = maximum > MAX_WIDTH ? [...WIDTH_LADDER, FULL_WIDTH] : WIDTH_LADDER
  return steps.find((step) => step >= requested) ?? maximum
}

function snapQuality(requested) {
  if (!Number.isFinite(requested) || requested < 20 || requested > 100) return DEFAULT_QUALITY
  return QUALITY_LADDER.reduce((best, step) =>
    Math.abs(step - requested) < Math.abs(best - requested) ? step : best)
}

/**
 * Reads the width and quality the legacy loader asked for and snaps both onto
 * fixed ladders. Clamping alone still left 2,400 possible widths per image, so
 * a crawler walking `thumbnail/1x` … `thumbnail/2400x` could exhaust the monthly
 * transformation quota. The ladder keeps every image to a fixed, small set.
 */
function legacyOptions(url) {
  const requestedWidth = Number(url.search.match(THUMBNAIL)?.[1])
  const requestedQuality = Number(url.search.match(QUALITY)?.[1])
  return {
    preset: 'fit',
    width: snapWidth(Number.isFinite(requestedWidth) && requestedWidth > 0 ? requestedWidth : MAX_WIDTH),
    quality: snapQuality(requestedQuality),
    focus: 'center',
  }
}

/**
 * Parses the versioned variant route. Widths must be on the ladder: the URL is
 * the cache key, so it has to describe exactly one output, and accepting
 * arbitrary widths would let a crawler mint a transformation per integer.
 */
function variantOptions(path) {
  const match = V2_ROUTE.exec(path)
  if (!match) return null
  const [, preset, rawWidth, focus, key] = match
  if (!Object.hasOwn(PRESETS, preset) || !FOCUS.has(focus)) return null
  const width = Number(rawWidth)
  const allowed = preset === 'full' ? [...WIDTH_LADDER, FULL_WIDTH] : WIDTH_LADDER
  if (!allowed.includes(width)) return null
  return {
    preset,
    key,
    width,
    // Aspect-preserving presets ignore the focal point; a crop needs one.
    focus: PRESETS[preset].ratio === null ? 'center' : focus,
    quality: preset === 'full' ? DEFAULT_QUALITY : 75,
  }
}

/**
 * The public link uses .webp while R2 retains the uploaded original format.
 * Only the dedicated Blog prefix is readable; original objects stay untouched.
 */
function safeKey(key) {
  if (!key || key.includes('\0')) return null
  let decoded
  try {
    const segments = key.split('/').map((segment) => decodeURIComponent(segment))
    if (segments.some((segment) => !segment || segment === '.' || segment === '..'
      || /[\\/\u0000-\u001f\u007f]/.test(segment)
      || /%(?:2e|2f|5c|25)/i.test(segment))) return null
    decoded = segments.join('/')
  } catch {
    return null
  }
  if (!decoded.startsWith('blog/obsidian/') || !IMAGE_EXTENSION.test(decoded)) return null
  if (decoded.split('/').some((part) => part === '..' || part === '.')) return null
  return decoded
}

function safeVideoKey(key) {
  if (!key || key.includes('\0')) return null
  let decoded
  try {
    const segments = key.split('/').map((segment) => decodeURIComponent(segment))
    if (segments.some((segment) => !segment || segment === '.' || segment === '..'
      || /[\\/\u0000-\u001f\u007f]/.test(segment)
      || /%(?:2e|2f|5c|25)/i.test(segment))) return null
    decoded = segments.join('/')
  } catch {
    return null
  }
  if (!decoded.startsWith('blog/obsidian/') || !VIDEO_EXTENSION.test(decoded)) return null
  if (decoded.split('/').some((part) => part === '..' || part === '.')) return null
  return decoded
}

function sourceKeys(key) {
  const stem = key.replace(/\.[^.]+$/, '')
  return [...new Set([key, ...SOURCE_EXTENSIONS.map((extension) => `${stem}${extension}`)])]
}

/** Re-encode a validated key so the redirect cannot smuggle a separator. */
function originalPath(key) {
  return `/webp/v2/original/${key.split('/').map((segment) => encodeURIComponent(segment)).join('/')}`
}

function originalRedirect(key, reason) {
  return new Response(null, {
    status: 302,
    headers: {
      // Relative redirects keep the browser on EdgeOne when it changes Host
      // to img.215320.xyz during origin pull.
      location: originalPath(key),
      'cache-control': 'no-store',
      vary: 'accept',
      'x-image-fallback': reason,
    },
  })
}

async function convert(request, env, object, key, transform, quality, headers, fallback) {
  try {
    const converted = await env.IMAGES.input(object.body)
      .transform(transform)
      .output({ format: 'image/webp', quality })
    if (!converted?.response) throw new Error('Image conversion returned no response')
    const response = converted.response({ headers })
    if (!response.ok) throw new Error('Image conversion returned an error response')
    return request.method === 'HEAD'
      ? new Response(null, { status: response.status, headers: response.headers })
      : response
  } catch (error) {
    console.error(JSON.stringify({
      message: 'Image conversion failed; serving original',
      error: error instanceof Error ? error.name : 'UnknownError',
    }))
    // Quota exhaustion, unsupported sources and transient encoder failures must
    // not break published notes or cache original bytes as a WebP thumbnail.
    return fallback ? fallback('conversion-failed') : originalRedirect(key, 'conversion-failed')
  }
}

/** The stored object type, falling back to the requested extension. */
function sourceContentType(object, key) {
  const stored = object.httpMetadata?.contentType
  if (stored && stored !== 'application/octet-stream') return stored
  const extension = key.slice(key.lastIndexOf('.')).toLowerCase()
  return {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.gif': 'image/gif', '.heic': 'image/heic', '.heif': 'image/heif',
    '.svg': SVG_TYPE, '.webp': 'image/webp',
  }[extension] || 'application/octet-stream'
}

async function readObject(env, key) {
  for (const candidate of sourceKeys(key)) {
    const object = await env.IMAGES_BUCKET.get(candidate)
    if (object?.body) return { object, sourceKey: candidate }
  }
  // Explicit migration aliases preserve links saved in old notes and cached pages.
  const aliases = await readImageAliases(env)
  for (const candidate of sourceKeys(key)) {
    const target = aliases[candidate]
    if (!target || target.bucket !== 'images' || !safeKey(target.key)) continue
    const object = await env.IMAGES_BUCKET.get(target.key)
    if (object?.body) return { object, sourceKey: target.key }
  }
  return null
}

async function readImageAliases(env) {
  if (!env.METADATA_BUCKET) return {}
  const object = await env.METADATA_BUCKET.get('image-aliases.json')
  return object?.body ? JSON.parse(await new Response(object.body).text()).objects || {} : {}
}

async function serveArchivedImage(request, env, url) {
  if (!['GET', 'HEAD'].includes(request.method)) return errorResponse(405, 'Method not allowed')
  // Older Obsidian notes used raw object URLs before the /webp route existed.
  const originalKey = safeKey(url.pathname.slice(1))
  if (originalKey) {
    const source = await readObject(env, originalKey)
    return source ? originalResponse(request, source.object, source.sourceKey) : errorResponse(404, 'Image not found')
  }
  let key
  try { key = decodeURIComponent(url.pathname.slice(1)) } catch { return errorResponse(404, 'Image not found') }
  if (!IMAGE_EXTENSION.test(key)) return errorResponse(404, 'Image not found')
  const aliases = await readImageAliases(env)
  const target = aliases[key]
  if (!target || target.bucket !== 'archive' || !env.ARCHIVE_BUCKET) return errorResponse(404, 'Image not found')
  const object = await env.ARCHIVE_BUCKET.get(target.key)
  return object?.body ? originalResponse(request, object, target.key) : errorResponse(404, 'Image not found')
}

/** Cloudflare Images cannot decode SVG, so vectors are passed through as-is. */
function isSvg(object, sourceKey) {
  return sourceContentType(object, sourceKey) === SVG_TYPE
}

function originalResponse(request, object, sourceKey, cacheControl = 'public, max-age=31536000, immutable') {
  const headers = new Headers({
    'x-content-type-options': 'nosniff',
    'content-type': sourceContentType(object, sourceKey),
    'cache-control': cacheControl,
    etag: object.httpEtag,
  })
  if (cacheControl === 'no-store') headers.set('vary', 'accept')
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(object.body, { status: 200, headers })
}

function videoContentType(object, key) {
  const stored = object.httpMetadata?.contentType
  if (stored && stored !== 'application/octet-stream') return stored
  return {
    '.m4v': 'video/x-m4v',
    '.mov': 'video/quicktime',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
  }[key.slice(key.lastIndexOf('.')).toLowerCase()] || 'application/octet-stream'
}

function parseVideoRange(value, size) {
  if (!value) return null
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim())
  if (!match || (!match[1] && !match[2]) || !Number.isInteger(size) || size <= 0) return false
  let start
  let end
  if (!match[1]) {
    const suffixLength = Number(match[2])
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) return false
    start = Math.max(0, size - suffixLength)
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Number(match[2]) : size - 1
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) {
    return false
  }
  return { start, end: Math.min(end, size - 1) }
}

/**
 * Native video elements request byte ranges instead of downloading a whole
 * clip. Use R2's own range read so a seek does not buffer the entire file in
 * the Worker isolate, and return 206 responses with stable validators.
 */
async function serveGalleryVideo(request, env, key) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-headers': 'range',
        'access-control-allow-methods': 'GET, HEAD, OPTIONS',
        'access-control-allow-origin': '*',
        'access-control-max-age': '86400',
      },
    })
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return errorResponse(405, 'Method not allowed', { allow: 'GET, HEAD' })
  }
  const bucket = env.IMAGES_BUCKET
  const metadata = typeof bucket.head === 'function'
    ? await bucket.head(key)
    : await bucket.get(key)
  if (!metadata) return errorResponse(404, 'Video not found')

  const size = Number(metadata.size)
  const requestedRange = request.headers.get('range')
  const range = parseVideoRange(requestedRange, size)
  const headers = new Headers({
    'accept-ranges': 'bytes',
    'access-control-expose-headers': 'accept-ranges, content-length, content-range, etag',
    'access-control-allow-origin': '*',
    'cache-control': 'public, max-age=31536000, immutable',
    'content-type': videoContentType(metadata, key),
    'x-content-type-options': 'nosniff',
  })
  if (metadata.httpEtag) headers.set('etag', metadata.httpEtag)

  if (range === false) {
    headers.set('content-range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  const object = range
    ? await bucket.get(key, { range: { offset: range.start, length: range.end - range.start + 1 } })
    : request.method === 'HEAD' ? metadata : await bucket.get(key)
  if (!object || (request.method === 'GET' && !object.body)) return errorResponse(404, 'Video not found')

  const responseSize = range ? range.end - range.start + 1 : size
  headers.set('content-length', String(responseSize))
  if (range) headers.set('content-range', `bytes ${range.start}-${range.end}/${size}`)
  return new Response(request.method === 'HEAD' ? null : object.body, {
    status: range ? 206 : 200,
    headers,
  })
}

function variantTransform(options) {
  const { preset, width, focus } = options
  if (PRESETS[preset].ratio === null) {
    // Cap the long edge rather than the width: a portrait photo at 3840 px wide
    // would otherwise decode to roughly 5760 px tall in the lightbox.
    return preset === 'full'
      ? { fit: 'scale-down', width, height: width }
      : { fit: 'scale-down', width }
  }
  return {
    // `crop` fills and crops like `cover` but never upscales, so a small source
    // is not blown up into blur. The card CSS already covers whatever comes back.
    fit: 'crop',
    width,
    height: Math.round(width / PRESETS[preset].ratio),
    ...(focus === 'center' ? {} : { gravity: focus }),
  }
}

async function serveVariant(request, env, options) {
  const found = await readObject(env, options.key)
  if (!found) return errorResponse(404, 'Image not found')
  if (isSvg(found.object, found.sourceKey)) {
    return originalResponse(request, found.object, found.sourceKey)
  }

  // An explicit WebP path always produces WebP, independent of Accept. The
  // Images binding encodes raw bytes with an explicit format; negotiation here
  // would depend on EdgeOne honoring Vary, which live checks showed it does not.
  // Original bytes remain on their own path; encoder failures redirect there.

  const etag = `"${found.object.httpEtag.replace(/^W\/|"/g, '')}-v2-${options.preset}-${options.width}-${options.focus}-q${options.quality}"`
  const headers = new Headers({
    'x-content-type-options': 'nosniff',
    'cache-control': 'public, max-age=31536000, immutable',
    etag,
  })
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers })
  }

  return convert(request, env, found.object, options.key, variantTransform(options), options.quality, headers)
}

async function readPostMedia(env, id) {
  if (!env.POSTS_BUCKET) return null
  const object = await env.POSTS_BUCKET.get(`${POSTS_MEDIA_PREFIX}${id}`)
  return object?.body ? object : null
}

/**
 * 博文正文附件按宽度出 WebP；和相册不同，正文图永远不裁切，只等比缩放。
 * 附件是 PDF 之类的非图片时，直接把原字节交回去，让浏览器自己决定。
 */
async function servePostVariant(request, env, width, id) {
  if (!WIDTH_LADDER.includes(width)) return errorResponse(404, 'Image not found')
  const object = await readPostMedia(env, id)
  if (!object) return errorResponse(404, 'Image not found')

  const fallback = (reason) => new Response(null, {
    status: 302,
    headers: {
      location: `${POSTS_MEDIA_ORIGIN}${id}`,
      'cache-control': 'no-store',
      'x-image-fallback': reason,
    },
  })

  if (isSvg(object, `posts/${id}.svg`)) {
    return originalResponse(request, object, `posts/${id}`)
  }

  const etag = `"${object.httpEtag.replace(/^W\/|"/g, '')}-posts-${width}-q75"`
  const headers = new Headers({
    'x-content-type-options': 'nosniff',
    'cache-control': 'public, max-age=31536000, immutable',
    etag,
  })
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers })
  }

  return convert(request, env, object, `posts/${id}`, { fit: 'scale-down', width }, 75, headers, fallback)
}

async function serveInfo(request, env, key) {
  const found = await readObject(env, key)
  if (!found) return errorResponse(404, 'Image not found')
  if (isSvg(found.object, found.sourceKey)) {
    return errorResponse(415, 'Metadata is unavailable for vector images')
  }
  const info = await env.IMAGES.info(found.object.body)
  if (!info?.width || !info?.height) return errorResponse(502, 'Image metadata unavailable')
  const body = JSON.stringify({
    width: info.width,
    height: info.height,
    format: info.format || null,
    fileSize: info.fileSize || null,
  })
  return new Response(request.method === 'HEAD' ? null : body, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  })
}

async function serveLegacy(request, env, url) {
  const match = /^\/webp\/(.+)$/.exec(url.pathname)
  const key = match ? safeKey(match[1]) : null
  if (!key) return errorResponse(404, 'Image not found')

  const found = await readObject(env, key)
  if (!found) return errorResponse(404, 'Image not found')
  if (isSvg(found.object, found.sourceKey)) {
    return originalResponse(request, found.object, found.sourceKey)
  }

  if (!acceptsWebp(request)) {
    // Legacy links have no separate variant URL, so the fallback must stay out
    // of every cache. New links never take this branch.
    return originalResponse(request, found.object, found.sourceKey, 'no-store')
  }

  const { width, quality } = legacyOptions(url)
  const etag = `"${found.object.httpEtag.replace(/^W\/|"/g, '')}-webp-${width}-q${quality}"`
  const headers = new Headers({
    'x-content-type-options': 'nosniff',
    'cache-control': 'public, max-age=31536000, immutable',
    etag,
    vary: 'accept',
  })
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers })
  }

  return convert(request, env, found.object, key, { fit: 'scale-down', width }, quality, headers)
}

async function serveImage(request, env, url) {
  const video = GALLERY_VIDEO_ROUTE.exec(url.pathname)
  if (video) {
    const key = safeVideoKey(video[1])
    return key ? serveGalleryVideo(request, env, key) : errorResponse(404, 'Video not found')
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return errorResponse(405, 'Method not allowed', { allow: 'GET, HEAD' })
  }

  const info = INFO_ROUTE.exec(url.pathname)
  if (info) {
    const key = safeKey(`blog/obsidian/${info[1]}`)
    return key ? serveInfo(request, env, key) : errorResponse(404, 'Image not found')
  }

  const original = V2_ORIGINAL_ROUTE.exec(url.pathname)
  if (original) {
    const key = safeKey(`blog/obsidian/${original[1]}`)
    if (!key) return errorResponse(404, 'Image not found')
    const found = await readObject(env, key)
    if (!found) return errorResponse(404, 'Image not found')
    return originalResponse(request, found.object, found.sourceKey)
  }

  const options = variantOptions(url.pathname)
  if (options) {
    const key = safeKey(`blog/obsidian/${options.key}`)
    if (!key) return errorResponse(404, 'Image not found')
    return serveVariant(request, env, { ...options, key })
  }

  const postVariant = POSTS_VARIANT_ROUTE.exec(url.pathname)
  if (postVariant) {
    return servePostVariant(request, env, Number(postVariant[1]), postVariant[2])
  }

  return serveLegacy(request, env, url)
}

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, formats: ['webp'] }), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
    }
    if (STATIC_ASSET_PATH.test(url.pathname)) {
      return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
    }

    try {
      if (url.pathname === GALLERY_MANIFEST_PATH) {
        return await serveGalleryManifest(request, env)
      }
      if (url.pathname === GALLERY_R2_CLEANUP_PATH) {
        if (!galleryAuthorized(request, env)) return errorResponse(401, 'Unauthorized')
        return await cleanupR2Objects(request, env)
      }
      const publicationRoute = /^\/webp\/gallery-status\/([a-f0-9-]{36})$/.exec(url.pathname)
      if (publicationRoute) return await galleryPublicationStatus(request, env, publicationRoute[1])
      if (url.pathname === GALLERY_ADMIN_PATH) return galleryAdminResponse(request)

      if (url.pathname === '/internal/gallery/albums') {
        if (!galleryAuthorized(request, env)) return errorResponse(401, 'Unauthorized')
        return request.method === 'GET'
          ? await listGalleryAlbumsForAdmin(env)
          : await createGalleryAlbum(request, env)
      }

      const directVideoRoute = /^\/internal\/gallery\/albums\/([a-f0-9-]{36})\/video-uploads(?:\/([a-f0-9-]{36})\/complete)?$/.exec(url.pathname)
      if (directVideoRoute) {
        if (!galleryAuthorized(request, env)) return errorResponse(401, 'Unauthorized')
        return await handleDirectVideoUpload(request, env, directVideoRoute[1], directVideoRoute[2], {
          readAlbum, writeAlbum, normalizeGalleryMedia, videoTrackDimensions,
        })
      }

      const galleryRoute = GALLERY_ALBUM_ROUTE.exec(url.pathname)
      if (galleryRoute) {
        if (!galleryAuthorized(request, env)) return errorResponse(401, 'Unauthorized')
        const [, id, action] = galleryRoute
        if (action === 'photos') return await uploadGalleryPhoto(request, env, id)
        if (action === 'videos') return await uploadGalleryVideo(request, env, id)
        return await publishGalleryAlbum(request, env, id)
      }
      const galleryAdminRoute = GALLERY_ADMIN_ROUTE.exec(url.pathname)
      if (galleryAdminRoute) {
        if (!galleryAuthorized(request, env)) return errorResponse(401, 'Unauthorized')
        return await deleteGalleryAlbum(request, env, galleryAdminRoute[1])
      }

      return url.pathname.startsWith(PUBLIC_PREFIX)
        ? await serveImage(request, env, url)
        : await serveArchivedImage(request, env, url)
    } catch (error) {
      const gallery = url.pathname === GALLERY_MANIFEST_PATH || url.pathname.startsWith('/internal/gallery/')
      console.error(JSON.stringify({
        message: gallery ? 'Gallery request failed' : 'Image conversion failed',
        path: url.pathname,
        error: error instanceof Error ? error.name : 'UnknownError',
      }))
      return errorResponse(
        502,
        gallery ? 'Gallery request failed' : 'Image conversion failed',
      )
    }
  },
}

export default worker
