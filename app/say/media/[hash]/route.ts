import { DEFAULT_SAY_ORIGIN, getSayOrigin } from '@/lib/say'
import { MAX_SAY_IMAGE_BYTES, SAY_DIGEST, SAY_MEDIA_PATH } from '@/lib/say-contract.mjs'
import { proxyPublicationMedia, publicationMedia } from '@/lib/publication-media'
import { THUMB_MAX_BYTES, thumbVariantUrl } from '@/lib/thumbs.mjs'

const types = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
const previewTypes = new Set(['image/webp'])

export async function GET(request: Request, { params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params
  const origin = getSayOrigin()
  const original = await publicationMedia(request, hash, {
    origin, path: SAY_MEDIA_PATH, digest: SAY_DIGEST, limit: MAX_SAY_IMAGE_BYTES, types,
  })
  const width = new URL(request.url).searchParams.get('w')
  if (origin !== DEFAULT_SAY_ORIGIN || !original.ok || (width !== '320' && width !== '640')) return original
  const type = original.headers.get('content-type')
  if (type !== 'image/jpeg' && type !== 'image/png') return original

  // The live origin must authorize the digest before using a cached variant.
  const variantUrl = thumbVariantUrl(`${width}/say/${hash}.webp`)
  if (!variantUrl) return original
  const variant = await proxyPublicationMedia(new URL(variantUrl), request.signal, {
    limit: THUMB_MAX_BYTES, types: previewTypes, accept: 'image/webp', timeoutMs: 2_500,
  })
  if (!variant.ok) return original

  try {
    // Buffer only the bounded preview so a failed read can still use the original.
    const bytes = await variant.arrayBuffer()
    const expected = variant.headers.get('content-length')
    if (!bytes.byteLength || (expected !== null && bytes.byteLength !== Number(expected))) return original
    void original.body?.cancel().catch(() => {})
    return new Response(bytes, { headers: variant.headers })
  } catch {
    return original
  }
}
