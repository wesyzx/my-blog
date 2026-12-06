/**
 * 列表卡片的封面兜底：没写 cover 时，用正文第一张博文附件当封面。
 * 只认 `/posts/media/<sha>`，外部链接和别的路径不动，避免把意料之外的图放到卡片上。
 */

const ATTACHMENT = '/posts/media/'

/** @param {string} content */
export function firstAttachmentImage(content) {
  if (typeof content !== 'string') return ''
  const pattern = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?\s*\)/g
  let match
  while ((match = pattern.exec(content)) !== null) {
    const url = match[1]
    if (url.startsWith(ATTACHMENT)) return url
  }
  return ''
}

/**
 * @param {{ cover?: string, content?: string }} post
 * @returns {string}
 */
export function coverOf(post) {
  if (post && typeof post.cover === 'string' && post.cover) return post.cover
  return post && typeof post.content === 'string' ? firstAttachmentImage(post.content) : ''
}
