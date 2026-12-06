import { getPostsOrigin } from '@/lib/posts'
import { publicationMedia } from '@/lib/publication-media'
import { MAX_POST_MEDIA_BYTES, POSTS_MEDIA_PATH, POST_DIGEST, POST_MEDIA_TYPES } from '@/lib/posts-contract.mjs'

// 正文图片的 WebP 变体由 img worker 生成（它直读 blog-posts 桶），
// 这里代理一次，让浏览器始终停在 guanyan.me，由 EdgeOne 缓存。
const IMAGE_ORIGIN = (process.env.IMG_API_URL || 'https://img.215320.xyz').replace(/\/+$/, '')
const VARIANT_WIDTHS = new Set([384, 640, 1080, 1920])
const VARIANT_CACHE = 'public, max-age=31536000, immutable'

async function variant(hash: string, width: number) {
  try {
    const upstream = await fetch(`${IMAGE_ORIGIN}/webp/posts/${width}/${hash}.webp`, {
      headers: { Accept: 'image/webp' },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (!upstream.ok || upstream.headers.get('content-type') !== 'image/webp' || !upstream.body) {
      await upstream.body?.cancel().catch(() => {})
      return null
    }
    return new Response(upstream.body, {
      headers: {
        'Content-Type': 'image/webp',
        'Cache-Control': VARIANT_CACHE,
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return null
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params
  const width = Number(new URL(request.url).searchParams.get('w'))

  // 任何一步不成立都退回原始附件，图片不会因为变体失败而裂开。
  if (VARIANT_WIDTHS.has(width) && hash.length === 64 && POST_DIGEST.test(hash)) {
    const response = await variant(hash, width)
    if (response) return response
  }

  return publicationMedia(request, hash, {
    origin: getPostsOrigin(), path: POSTS_MEDIA_PATH, digest: POST_DIGEST, limit: MAX_POST_MEDIA_BYTES,
    types: POST_MEDIA_TYPES, downloads: true,
  })
}
