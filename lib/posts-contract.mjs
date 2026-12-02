import { parsePostMarkdown, safePostUrl, walkMarkdown } from './post-markdown.mjs'
import { sayDateIsValid, sayImageType } from './say-contract.mjs'

/** @typedef {{slug: string, title: string, date: string, category: string, tags: string[], excerpt: string, cover: string, published: true, content: string, media: string[]}} PublishedPost */
/** @typedef {{version: 1, complete: true, revision: string, entries: PublishedPost[]}} PostsSnapshot */

export const POSTS_SNAPSHOT_PATH = '/v1/snapshot'
export const POSTS_MEDIA_PATH = '/v1/media/'
export const POST_MEDIA_PREFIX = '/posts/media/'
export const MAX_POSTS_SNAPSHOT_BYTES = 12 * 1024 * 1024
export const MAX_POST_MEDIA_BYTES = 12 * 1024 * 1024
export const POST_DIGEST = /^[a-f0-9]{64}$/
export const POST_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'])
export const POST_MEDIA_TYPES = new Set([...POST_IMAGE_TYPES, 'application/pdf'])

/** @param {Uint8Array} bytes */
export function postMediaType(bytes) {
  if (bytes.length > 5 && [37, 80, 68, 70, 45].every((byte, index) => bytes[index] === byte)) return 'application/pdf'
  return sayImageType(bytes)
}

/** @param {string} url */
export function postMediaId(url) {
  const id = url.startsWith(POST_MEDIA_PREFIX) ? url.slice(POST_MEDIA_PREFIX.length) : ''
  return id.length === 64 && POST_DIGEST.test(id) ? id : null
}

/** @param {unknown} value @returns {PostsSnapshot | null} */
export function parsePostsSnapshot(value) {
  const input = /** @type {Partial<PostsSnapshot> | null} */ (value)
  if (input?.version !== 1 || input.complete !== true || typeof input.revision !== 'string' ||
      input.revision.length !== 64 || !POST_DIGEST.test(input.revision) || !Array.isArray(input.entries)) return null
  const slugs = new Set()
  const entries = []
  for (const post of input.entries) {
    if (!post || post.published !== true || !Array.isArray(post.tags) ||
        !post.tags.every((tag) => typeof tag === 'string') ||
        !Array.isArray(post.media) || !post.media.every((id) => typeof id === 'string' && id.length === 64 && POST_DIGEST.test(id)) ||
        new Set(post.media).size !== post.media.length) return null
    const { slug, title, date, category, tags, excerpt, cover, content, media } = post
    if (typeof slug !== 'string' || !slug.trim() || /[/\\?#%\u0000-\u001f\u007f]/u.test(slug) ||
        slug === '.' || slug === '..' || slugs.has(slug) ||
        typeof title !== 'string' || !title.trim() || typeof date !== 'string' || !sayDateIsValid(date) ||
        typeof category !== 'string' || typeof excerpt !== 'string' || typeof cover !== 'string' ||
        (cover && !safePostUrl(cover, true)) || typeof content !== 'string') return null
    slugs.add(slug)
    entries.push({ slug, title, date, category, tags, excerpt, cover, published: true, content, media })
  }
  return { version: 1, complete: true, revision: input.revision, entries }
}

/** @param {PostsSnapshot} snapshot */
export function postSnapshotMedia(snapshot) {
  return new Set(snapshot.entries.flatMap((post) => post.media))
}

/**
 * Derive media dependencies from the actual body and cover. A true value
 * requires an image, even when the same object is also linked as a download.
 * @param {Pick<PublishedPost, 'content' | 'cover'>} post
 */
export function postMediaReferences(post) {
  /** @type {Map<string, boolean>} */
  const refs = new Map()
  const remember = (/** @type {string} */ url, /** @type {boolean} */ image) => {
    const id = postMediaId(url)
    if (id) refs.set(id, image || refs.get(id) === true)
    else if (url.startsWith(POST_MEDIA_PREFIX)) throw new Error('Invalid post attachment URL')
  }
  remember(post.cover, true)
  const { root, definitions } = parsePostMarkdown(post.content)
  walkMarkdown(root, (node) => {
    if (node.type === 'image' || node.type === 'link') remember(node.url, node.type === 'image')
    if (node.type === 'imageReference' || node.type === 'linkReference') {
      const url = definitions.get(node.identifier)?.url
      if (url) remember(url, node.type === 'imageReference')
    }
  })
  return refs
}
