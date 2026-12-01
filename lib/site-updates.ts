import 'server-only'
import { getAllPosts } from '@/lib/posts'
import { getAllFoodPosts } from '@/lib/food'
import { getAllGalleryItems, type GalleryMeta } from '@/lib/gallery'
import { isSectionVisible } from '@/lib/site-visibility'
import { getSayData, sayExcerpt, sayImageUrl } from '@/lib/say'

export interface SiteUpdate {
  id: string
  kind: 'post' | 'gallery' | 'food' | 'say'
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

export function getAllSiteUpdates(say?: Awaited<ReturnType<typeof getSayData>>): SiteUpdate[] {
  const posts = getAllPosts()
  const gallery = getAllGalleryItems()
  const food = getAllFoodPosts()

  return [
    ...posts.map((post): SiteUpdate => ({
      id: `post-${post.slug}`,
      kind: 'post',
      title: post.title,
      detail: post.excerpt || undefined,
      cover: post.cover || undefined,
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
    ...(isSectionVisible('/food') ? food.map((place): SiteUpdate => ({
      id: `food-${place.slug}`,
      kind: 'food',
      title: place.title,
      detail: place.address || place.location,
      cover: place.cover || undefined,
      date: place.date,
      href: `/food/${encodeURIComponent(place.slug)}`,
    })) : []),
    ...(say?.entries.map((entry): SiteUpdate => {
      const excerpt = sayExcerpt(entry)
      const image = entry.parts.find((part) => 'image' in part)
      return {
        id: `say-${entry.id}`,
        kind: 'say',
        title: entry.title || excerpt || '看图片',
        detail: entry.title ? excerpt : undefined,
        cover: image && 'image' in image ? sayImageUrl(say.origin, image.image) : undefined,
        coverAlt: image && 'alt' in image ? image.alt : undefined,
        date: entry.date,
        href: `/say/${entry.id}`,
      }
    }) ?? []),
  ].sort((a, b) => dateValue(b.date) - dateValue(a.date))
}
