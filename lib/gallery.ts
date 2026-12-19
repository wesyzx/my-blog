import 'server-only'
import { cache } from 'react'
import { bundleData } from './data-bundle'
import { fetchUpstream, galleryManifestUrls } from '@/lib/fetch-upstream'
import { liveGallery } from './gallery-live.mjs'
import { readLimited } from './read-limited.mjs'
import { decodeRouteSlug } from './slug'

const GALLERY_MAX_BYTES = 8 * 1024 * 1024
const GALLERY_FRESH_MS = 15_000

interface GalleryImage {
  kind?: 'image'
  src: string
  width: number
  height: number
  order?: number
}

export interface GalleryVideo {
  kind: 'video'
  src: string
  width: number
  height: number
  order?: number
  duration?: number
  poster?: string
  mimeType?: string
}

export type GalleryMedia = GalleryImage | GalleryVideo

export interface GalleryMeta {
  publicationRevision?: string
  slug: string
  aliases?: string[]
  title: string
  date: string
  category: string // 旅游 / 美食 / 日常 / 摄影
  cover: string
  images: GalleryMedia[]
  excerpt: string
  published: boolean
  relatedSayIds?: string[]
}

export interface GalleryItem extends GalleryMeta {
  content: string
  source?: string
  albumId?: string
}

const galleryConfig = (bundleData as { galleryLive?: { managedIds: string[] } | null }).galleryLive
const liveGalleryEnabled = Boolean(galleryConfig && process.env.GALLERY_LIVE_READ !== '0')

export interface GalleryReadResult {
  items: GalleryItem[]
  ok: boolean
}

type GalleryCache = {
  current?: { result: GalleryReadResult; expires: number }
  pending?: Promise<GalleryReadResult>
}

const defaultGalleryCache: GalleryCache = {}
const apexGalleryCache: GalleryCache = {}

async function loadGalleryManifest(bundled: GalleryItem[], managedIds: string[]): Promise<GalleryReadResult> {

  // A failed fetch must never show previously withdrawn Worker albums.
  const local = bundled.filter((album) => album.source !== 'r2')
  const urls = galleryManifestUrls()
  const deadline = AbortSignal.timeout(3500)
  const otherRequests = new AbortController()
  const signal = AbortSignal.any([deadline, otherRequests.signal])
  try {
    const items = await Promise.any(urls.map(async (url) => {
      const response = await fetchUpstream(new URL(url), {
        cache: 'no-store', redirect: 'error', signal, headers: { Accept: 'application/json' },
      }, 'gallery')
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`Gallery manifest HTTP ${response.status}`)
      }
      const bytes = await readLimited(response, GALLERY_MAX_BYTES)
      if (!bytes) throw new Error('Gallery manifest body is unavailable')
      const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      return await liveGallery(local, managedIds, manifest) as GalleryItem[]
    }))
    return { items, ok: true }
  } catch {
    return { items: local, ok: false }
  } finally {
    otherRequests.abort()
  }
}

export const getAllGalleryItemsWithStatus = cache(async (fresh = false, apexCache = false): Promise<GalleryReadResult> => {
  const bundled = bundleData.gallery as GalleryItem[]
  if (!liveGalleryEnabled || !galleryConfig) return { items: bundled, ok: true }

  if (fresh) return loadGalleryManifest(bundled, galleryConfig.managedIds)
  const scope = apexCache ? apexGalleryCache : defaultGalleryCache
  if (scope.current && Date.now() < scope.current.expires) return scope.current.result
  if (scope.pending) return scope.pending

  const pending = loadGalleryManifest(bundled, galleryConfig.managedIds)
  if (apexCache) {
    scope.current = undefined
    scope.pending = pending
  }
  try {
    const result = await pending
    if (result.ok && (!apexCache || scope.pending === pending)) {
      scope.current = { result, expires: Date.now() + GALLERY_FRESH_MS }
    }
    return result
  } finally {
    if (scope.pending === pending) scope.pending = undefined
  }
})

export const getAllGalleryItems = cache(async (fresh = false, apexCache = false): Promise<GalleryItem[]> => {
  return (await getAllGalleryItemsWithStatus(fresh, apexCache)).items
})

export async function getGalleryBySlug(slug: string, apexCache = false): Promise<GalleryItem | null> {
  const decodedSlug = decodeRouteSlug(slug)
  return (await getAllGalleryItems(false, apexCache)).find(i => i.slug === decodedSlug || i.aliases?.includes(decodedSlug)) || null
}
