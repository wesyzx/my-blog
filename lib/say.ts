import 'server-only'
import { cache } from 'react'
import { SAY_MEDIA_PATH, SAY_SNAPSHOT_PATH, parseSaySnapshot, type SayEntry } from './say-contract.mjs'

export const SAY_COMMENTS_ANCHOR = 'comments'

const sayDateFormatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeZone: 'UTC' })

export function formatSayDate(date: string) {
  return sayDateFormatter.format(new Date(date))
}

export function sayHref(id: string) {
  return `/say/${id}`
}

export const getSayData = cache(async () => {
  const configured = process.env.SAY_API_URL ?? (process.env.NODE_ENV === 'production' ? 'https://say.215320.xyz' : undefined)
  if (!configured) return null
  try {
    const endpoint = new URL(configured)
    const loopback = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
    if ((!loopback && endpoint.protocol !== 'https:') || endpoint.username || endpoint.password) return null
    const response = await fetch(new URL(SAY_SNAPSHOT_PATH, endpoint.origin), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3_000),
    })
    if (!response.ok) return null
    const snapshot = parseSaySnapshot(await response.json())
    return snapshot ? { entries: snapshot.entries, origin: endpoint.origin } : null
  } catch {
    return null
  }
})

export function sayImageUrl(origin: string, id: string) {
  return new URL(`${SAY_MEDIA_PATH}${id}`, origin).href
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
