import { getSayOrigin } from '@/lib/say'
import { MAX_SAY_IMAGE_BYTES, SAY_DIGEST, SAY_MEDIA_PATH } from '@/lib/say-contract.mjs'

import { publicationMedia } from '@/lib/publication-media'

const types = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

export async function GET(request: Request, { params }: { params: Promise<{ hash: string }> }) {
  return publicationMedia(request, (await params).hash, {
    origin: getSayOrigin(), path: SAY_MEDIA_PATH, digest: SAY_DIGEST, limit: MAX_SAY_IMAGE_BYTES, types,
  })
}
