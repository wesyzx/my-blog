import {
  MAX_POST_MEDIA_BYTES, MAX_POSTS_SNAPSHOT_BYTES, POSTS_MEDIA_PATH, POSTS_SNAPSHOT_PATH,
  POST_DIGEST, POST_IMAGE_TYPES, POST_MEDIA_TYPES,
  parsePostsSnapshot, postMediaReferences, postMediaType, postSnapshotMedia,
} from '../../lib/posts-contract.mjs'
import { snapshotWorker } from '../snapshot-worker.mjs'

async function verifyMedia(snapshot, bucket) {
  const required = new Map()
  for (const post of snapshot.entries) {
    let refs
    try { refs = postMediaReferences(post) } catch { return false }
    if (refs.size !== post.media.length || post.media.some((id) => !refs.has(id))) return false
    for (const [id, image] of refs) required.set(id, image || required.get(id) === true)
  }
  const dependencies = [...required]
  // R2 requests are bounded to six concurrent operations.
  for (let index = 0; index < dependencies.length; index += 6) {
    const group = dependencies.slice(index, index + 6)
    const valid = await Promise.all(group.map(async ([id, image]) => {
      const object = await bucket.head(`media/${id}`)
      const types = image ? POST_IMAGE_TYPES : POST_MEDIA_TYPES
      return object && object.size > 0 && object.size <= MAX_POST_MEDIA_BYTES &&
        types.has(object.httpMetadata?.contentType)
    }))
    if (valid.some((ok) => !ok)) return false
  }
  return true
}

export default snapshotWorker({
  bucketBinding: 'POSTS_BUCKET',
  tokenBinding: 'POSTS_PUBLISH_TOKEN',
  snapshotPath: POSTS_SNAPSHOT_PATH,
  mediaPath: POSTS_MEDIA_PATH,
  digestPattern: POST_DIGEST,
  snapshotLimit: MAX_POSTS_SNAPSHOT_BYTES,
  mediaLimit: MAX_POST_MEDIA_BYTES,
  parseSnapshot: parsePostsSnapshot,
  mediaIds: postSnapshotMedia,
  mediaType: postMediaType,
  storageError: 'Post storage unavailable',
  verifyMedia,
  mediaHeaders: (type) => type === 'application/pdf' ? {
    'Content-Disposition': 'attachment; filename="attachment.pdf"',
    'Content-Security-Policy': 'sandbox',
  } : {},
})
