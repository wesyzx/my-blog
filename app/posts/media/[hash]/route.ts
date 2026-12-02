import { getPostsOrigin } from '@/lib/posts'
import { publicationMedia } from '@/lib/publication-media'
import { MAX_POST_MEDIA_BYTES, POSTS_MEDIA_PATH, POST_DIGEST, POST_MEDIA_TYPES } from '@/lib/posts-contract.mjs'

export async function GET(request: Request, { params }: { params: Promise<{ hash: string }> }) {
  return publicationMedia(request, (await params).hash, {
    origin: getPostsOrigin(), path: POSTS_MEDIA_PATH, digest: POST_DIGEST, limit: MAX_POST_MEDIA_BYTES,
    types: POST_MEDIA_TYPES, downloads: true,
  })
}
