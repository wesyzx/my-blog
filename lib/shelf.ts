import 'server-only'
import { fetchUpstream } from '@/lib/fetch-upstream'
import { cache } from 'react'
import bundledShelf from '@/content/shelf.json'
import { SHELF_SNAPSHOT_PATH, parseShelfSnapshot, shelfCoverUrl } from './shelf-contract.mjs'
import { fetchEdgeKVProxy } from './edgeone-kv'

export type ShelfKind = 'book' | 'movie' | 'tv' | 'music'
export type ShelfStatus = 'done' | 'doing' | 'mark'
type ShelfSource = 'douban' | 'neodb'

interface ShelfColors {
  bg: string
  fg: string
  band: string
  bandFg: string
  paper: string
  paperFg: string
  isDark: boolean
}

export interface ShelfItem {
  id: string
  kind: ShelfKind
  source?: ShelfSource
  title: string
  creator: string
  year: string
  seasonNumber?: number
  cover: string
  coverSource?: string
  aspect: number
  colors: ShelfColors
  doubanRating: number | null
  ratingCount: number
  summary: string
  url: string
  pages: number | null
  minutes: number | null
  myRating: number | null
  comment: string
  status: ShelfStatus
  date: string
}

export interface ShelfData {
  syncedAt: string
  source: string
  items: ShelfItem[]
}

const bundled = bundledShelf as unknown as ShelfData

export function isLiveShelf(data: ShelfData) {
  return data !== bundled
}

export function getShelfOrigin() {
  // Cloudflare Workers may not expose NODE_ENV; production must still use the live snapshot.
  const configured = process.env.MEDIA_API_URL ?? process.env.SHELF_API_URL ??
    (process.env.NODE_ENV === 'development' ? '' : 'https://media.215320.xyz')
  try {
    const endpoint = new URL(configured)
    const loopback = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
    if ((!loopback && endpoint.protocol !== 'https:') || endpoint.username || endpoint.password) return null
    return endpoint.origin
  } catch {
    return null
  }
}

/**
 * 优先读 Worker 上的实时快照；本地开发、构建期没有配置、或 Worker 不可用时，
 * 回落到仓库内最后一次同步的 content/shelf.json，页面不会因为上游波动变空。
 */
export const getShelfData = cache(async (fresh = false): Promise<ShelfData> => {
  const origin = getShelfOrigin()
  if (!origin) return bundled
  try {
    const proxy = await fetchEdgeKVProxy('media', undefined, fresh)
    if (proxy) {
      try {
        const snapshot = parseShelfSnapshot(await proxy.json())
        if (snapshot) return { syncedAt: snapshot.syncedAt, source: snapshot.source, items: snapshot.items.map((item) => ({ ...item, cover: shelfCoverUrl(origin, item.cover) })) }
      } catch {}
    }
    const response = await fetchUpstream(new URL(SHELF_SNAPSHOT_PATH, origin), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3_000),
    }, 'shelf')
    if (!response.ok) return bundled
    const snapshot = parseShelfSnapshot(await response.json())
    if (!snapshot) return bundled
    return {
      syncedAt: snapshot.syncedAt,
      source: snapshot.source,
      items: snapshot.items.map((item) => ({ ...item, cover: shelfCoverUrl(origin, item.cover) })),
    }
  } catch {
    return bundled
  }
})
