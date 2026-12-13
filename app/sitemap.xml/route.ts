import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/metadata'
import { getAllPosts } from '@/lib/posts'
import { getAllGalleryItemsWithStatus } from '@/lib/gallery'
import { isSectionVisible } from '@/lib/site-visibility'
import { publicXmlCacheControl, UNCACHED_XML, xml } from '@/lib/rss-content'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const [posts, { items: albums, ok: albumsAvailable }] = await Promise.all([
    getAllPosts(),
    getAllGalleryItemsWithStatus(false, request.headers.get('host') === 'guanyan.me'),
  ])
  if (!posts) return new Response('Post publication is unavailable', {
    status: 503, headers: { 'Cache-Control': UNCACHED_XML },
  })

  // 说说和相册列表改为静态骨架 + 浏览器读数据，文字版保留可被不执行 JS 的爬虫读取的正文索引。
  const staticPages = ['', '/archive', '/posts', '/say', '/text/say', '/gallery', '/text/gallery', '/workouts', '/shelf', '/message', '/about']
    .filter((path) => isSectionVisible(path))
    .map((path) => ({ url: `${SITE_URL}${path}`, changeFrequency: 'weekly' as const }))
  const postPages = posts.map((post) => ({ url: `${SITE_URL}/posts/${encodeURIComponent(post.slug)}`, lastModified: post.date }))
  const galleryPages = albums.map((album) => ({
    url: `${SITE_URL}/gallery/${encodeURIComponent(album.slug)}`, lastModified: album.date,
  }))
  const pages: MetadataRoute.Sitemap = [...staticPages, ...postPages, ...galleryPages]
  const urls = pages.map(({ url, lastModified, changeFrequency }) => {
    const modified = lastModified instanceof Date ? lastModified.toISOString() : lastModified
    return `  <url><loc>${xml(url)}</loc>${modified ? `<lastmod>${xml(modified)}</lastmod>` : ''}${changeFrequency ? `<changefreq>${changeFrequency}</changefreq>` : ''}</url>`
  })
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`
  return new Response(body, { headers: {
    'Content-Type': 'application/xml; charset=utf-8',
    'Cache-Control': albumsAvailable ? publicXmlCacheControl(request) : UNCACHED_XML,
  } })
}
