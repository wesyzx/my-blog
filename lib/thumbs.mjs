/**
 * 缩略图契约：Blob key = `<width>/<source key>.webp`。
 *
 * 两种来源：
 *   posts/<sha>.webp       博文附件（R2 blog-posts，原始字节，没有缩放）
 *   blog/obsidian/<path>   相册/Obsidian 配图（img worker 的 WebP）
 *
 * 只服务列表页封面这类小图；正文大图继续留在 Cloudflare，
 * 因为 EdgeOne Blob 每月只有 10 GB 传输额度。
 */

export const THUMB_STORE = 'blog-thumbs'
export const THUMB_WIDTHS = Object.freeze([640, 1200])
export const THUMB_MAX_BYTES = 1000000
export const THUMB_CACHE_CONTROL = 'public, max-age=31536000, immutable'

const SEGMENT = /^[^\u0000-\u001f\u007f/\\?#%]+$/u
const POST_MEDIA = /^posts\/([a-f0-9]{64})\.webp$/
const SAY_MEDIA = /^say\/([a-f0-9]{64})\.webp$/
const BLOG_MARKER = '/blog/obsidian/'

/**
 * 把路由里的 [...] 段解析成 Blob key。
 * @param {unknown} segments
 * @returns {{ width: number, key: string } | null}
 */
export function parseThumbPath(segments) {
  if (!Array.isArray(segments) || segments.length < 3) return null
  const width = Number(segments[0])
  if (!THUMB_WIDTHS.includes(width)) return null
  const parts = segments.slice(1)
  if (!parts.every((part) => typeof part === 'string' && SEGMENT.test(part) && part !== '.' && part !== '..')) return null
  const last = parts.at(-1)
  if (!last || !last.endsWith('.webp') || last === '.webp') return null
  return { width, key: `${width}/${parts.join('/')}` }
}

/**
 * Blob 没命中时的回源地址：直接给原图，别在函数里现场转码。
 * @param {string} key
 * @returns {string | null}
 */
export function thumbSourceUrl(key) {
  const [width, ...rest] = key.split('/')
  if (!THUMB_WIDTHS.includes(Number(width)) || rest.length === 0) return null
  const tail = rest.join('/')

  const post = POST_MEDIA.exec(tail)
  if (post) return `https://posts.215320.xyz/v1/media/${post[1]}`

  const say = SAY_MEDIA.exec(tail)
  if (say) return `https://say.215320.xyz/v1/media/${say[1]}`

  if (tail.startsWith('blog/obsidian/')) {
    // 用 worker 自己的域名：Cloudflare 的 /cdn-cgi/image 只允许同 zone 的源。
    return `https://img.215320.xyz/webp/${tail}`
  }
  return null
}

/** 未预热时先尝试已有的 Cloudflare WebP 变体，再由调用方回退原图。 */
export function thumbVariantUrl(key) {
  const [width, ...rest] = key.split('/')
  const tail = rest.join('/')
  const post = /^posts\/([a-f0-9]{64})\.webp$/.exec(tail)
  if (post) return `https://img.215320.xyz/webp/posts/${width}/${post[1]}.webp`
  const say = /^say\/([a-f0-9]{64})\.webp$/.exec(tail)
  return say ? `https://img.215320.xyz/cdn-cgi/image/width=${width},format=webp,quality=78/https://say.215320.xyz/v1/media/${say[1]}` : null
}

/** Blob key 里的中文和空格要逐段编码，路由那边会解码回 key。 */
export function thumbPath(key) {
  return key.split('/').map((segment) => encodeURIComponent(segment)).join('/')
}

/**
 * 封面要用的 src / srcSet；任意一档缺失就返回 null，让调用方继续用原方案。
 * @param {unknown} src
 * @returns {{ src: string, srcSet: string } | null}
 */
export function thumbSources(src) {
  const small = thumbKeyFromCover(src, 640)
  const large = thumbKeyFromCover(src, 1200)
  if (!small || !large) return null
  return {
    src: `/thumbs/${thumbPath(small)}`,
    srcSet: `/thumbs/${thumbPath(small)} 640w, /thumbs/${thumbPath(large)} 1200w`,
  }
}

/**
 * 从封面地址推出缩略图 key；外部图片和博文以外的地址返回 null。
 * @param {unknown} src
 * @param {number} width
 * @returns {string | null}
 */
export function thumbKeyFromCover(src, width) {
  if (typeof src !== 'string' || !THUMB_WIDTHS.includes(width)) return null

  const post = /^\/posts\/media\/([a-f0-9]{64})$/.exec(src)
  if (post) return `${width}/posts/${post[1]}.webp`

  const say = /^\/say\/media\/([a-f0-9]{64})$/.exec(src)
  if (say) return `${width}/say/${say[1]}.webp`

  let url
  try {
    url = new URL(src)
  } catch {
    return null
  }
  if (!['img.guanyan.me', 'img.215320.xyz'].includes(url.hostname)) return null
  const at = url.pathname.indexOf(BLOG_MARKER)
  if (at < 0) return null
  let key
  try {
    key = decodeURIComponent(url.pathname.slice(at + 1))
  } catch {
    return null
  }
  if (!key.endsWith('.webp')) return null
  return `${width}/${key}`
}
