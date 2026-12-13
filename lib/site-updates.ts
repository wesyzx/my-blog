import 'server-only'
import type { PostMeta } from '@/lib/posts'
import type { GalleryMeta } from '@/lib/gallery'
import { getSayData, sayExcerpt, sayHref, sayImageUrl } from '@/lib/say'

export interface SiteUpdate {
  id: string
  kind: 'post' | 'gallery' | 'say'
  title: string
  detail?: string
  cover?: string
  coverAlt?: string
  date: string
  href: string
  album?: GalleryMeta
}

function dateValue(value: string) {
  const parsed = new Date(value).getTime()
  return Number.isNaN(parsed) ? 0 : parsed
}

export function getAllSiteUpdates(posts: PostMeta[], gallery: GalleryMeta[], say?: Awaited<ReturnType<typeof getSayData>>): SiteUpdate[] {
  return [
    ...posts.map((post): SiteUpdate => ({
      id: `post-${post.slug}`,
      kind: 'post',
      title: post.title,
      detail: post.excerpt || undefined,
      cover: post.cardCover || undefined,
      date: post.date,
      href: `/posts/${encodeURIComponent(post.slug)}`,
    })),
    ...gallery.map((album): SiteUpdate => ({
      id: `gallery-${album.slug}`,
      kind: 'gallery',
      title: album.title,
      date: album.date,
      href: `/gallery/${encodeURIComponent(album.slug)}`,
      album,
    })),
    ...(say?.entries.map((entry): SiteUpdate => {
      const excerpt = sayExcerpt(entry)
      const image = entry.parts.find((part) => 'image' in part)
      return {
        id: `say-${entry.id}`,
        kind: 'say',
        title: excerpt || '查看图片说说',
        cover: image && 'image' in image ? sayImageUrl(image.image) : undefined,
        coverAlt: image && 'alt' in image ? image.alt : undefined,
        date: entry.date,
        href: sayHref(entry.id),
      }
    }) ?? []),
  ].sort((a, b) => dateValue(b.date) - dateValue(a.date))
}
