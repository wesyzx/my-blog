import type { SayEntry } from './say-contract.mjs'
import { edgeMediaUrl } from './media-route'

export const SAY_COMMENTS_ANCHOR = 'comments'

const sayDateFormatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeZone: 'UTC' })

export function formatSayDate(date: string) {
  return sayDateFormatter.format(new Date(date))
}

export function sayHref(id: string) {
  return `/say/${id}`
}

export function sayImageUrl(id: string) {
  return edgeMediaUrl('say', id) || `/say/media/${id}`
}

export function sayExcerpt(entry: SayEntry) {
  const part = entry.parts.find((part) => 'text' in part)
  if (!part || !('text' in part)) return ''
  const characters = Array.from(part.text.replace(/\s+/g, ' '))
  return characters.length <= 90 ? characters.join('') : `${characters.slice(0, 90).join('')}…`
}

export function sayLabel(entry: SayEntry) {
  const image = entry.parts.find((part) => 'image' in part)
  return sayExcerpt(entry) || entry.title || image?.alt || '图片说说'
}
