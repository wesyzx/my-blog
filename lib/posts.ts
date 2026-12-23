import 'server-only'
import { fetchUpstream } from '@/lib/fetch-upstream'
import { cache } from 'react'
import { bundleData } from './data-bundle'
import { decodeRouteSlug } from './slug'
import { MAX_POSTS_SNAPSHOT_BYTES, POSTS_SNAPSHOT_PATH, parsePostsSnapshot } from './posts-contract.mjs'
import { readLimited } from './read-limited.mjs'
import { safePostUrl } from './post-markdown.mjs'
import { coverOf } from './post-cover.mjs'
import { fetchEdgeKVProxy } from './edgeone-kv'

export interface PostMeta {
  slug: string
  title: string
  date: string
  category: string
  tags: string[]
  excerpt: string
  /** 作者显式设置的封面；没设就是空，文章页不兜底 */
  cover: string
  /** 列表卡片用的图：显式封面，或正文第一张附件兜底 */
  cardCover: string
  published: boolean
}

export interface Post extends PostMeta {
  content: string
}

function configuredPostsUrl() {
  return process.env.POSTS_API_URL ?? (process.env.NODE_ENV === 'production' ? 'https://posts.215320.xyz' : '')
}

export function getPostsOrigin() {
  try {
    const url = new URL(configuredPostsUrl())
    const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if ((!loopback && url.protocol !== 'https:') || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) return null
    return url.origin
  } catch {
    return null
  }
}

export const getAllPosts = cache(async (fresh = false): Promise<Post[] | null> => {
  // Local development and explicit overrides can use the bundled content.
  // Keep withdrawn content out when the production Worker is unavailable.
  // cover 只认作者自己写的封面；没写就在文章页老实不显示，不把正文里的图再放大一遍。
  // 列表卡片另用 cardCover 兜底，卡片需要图，但不该反过来影响文章页。
  const withCover = (post: Omit<Post, 'cardCover'>): Post => {
    const cover = safePostUrl(post.cover, true)
    return { ...post, cover, cardCover: safePostUrl(coverOf({ cover, content: post.content }), true) }
  }

  if (!configuredPostsUrl()) {
    return (bundleData.posts as Post[]).map(withCover)
  }

  const origin = getPostsOrigin()
  if (!origin) return null
  try {
    const proxy = await fetchEdgeKVProxy('posts', undefined, fresh)
    if (proxy) {
      try {
        const snapshot = parsePostsSnapshot(await proxy.json())
        if (snapshot) return snapshot.entries.map(withCover)
      } catch {}
    }
    const response = await fetchUpstream(new URL(POSTS_SNAPSHOT_PATH, origin), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3_000),
    }, 'posts')
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    const bytes = await readLimited(response, MAX_POSTS_SNAPSHOT_BYTES)
    if (!bytes) return null
    const snapshot = parsePostsSnapshot(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
    return snapshot?.entries.map(withCover) ?? null
  } catch {
    return null
  }
})

export function getPostBySlug(posts: Post[], slug: string) {
  const decoded = decodeRouteSlug(slug)
  return posts.find((post) => post.slug === slug || post.slug === decoded)
}
