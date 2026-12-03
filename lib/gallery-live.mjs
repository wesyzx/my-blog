import { isBlogImage } from './blog-images.mjs'
import { albumRevision } from './publication-revision.mjs'

const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const validSlug = (value) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 160 && !/[\\/?#%\u0000-\u001f\u007f]/.test(value) && value !== '.' && value !== '..'

function isVideo(source) {
  try {
    const url = new URL(source)
    return ['https://img.guanyan.me', 'https://img.215320.xyz'].includes(url.origin)
      && !url.username && !url.password
      && /^\/webp\/video\/blog\/obsidian\/.+\.(?:m4v|mov|mp4|webm)$/i.test(url.pathname)
  } catch {
    return false
  }
}

function isMedia(media) {
  return media && (media.kind === 'video' ? isVideo(media.src) : isBlogImage(media.src))
    && Number.isInteger(media.width) && media.width > 0
    && Number.isInteger(media.height) && media.height > 0
    && (!media.poster || isBlogImage(media.poster))
}

export async function liveGallery(local, managedIds, manifest) {
  if (!Array.isArray(manifest?.albums) || manifest.albums.length > 1000
    || (manifest.version !== undefined && manifest.version !== 1)) throw new Error('Invalid gallery manifest')
  const owned = new Set([...managedIds, ...local.map((album) => album.albumId)])
  const routes = new Set(local.flatMap((album) => [album.slug, ...(album.aliases || [])]))
  const candidates = manifest.albums.filter((album) => album && !owned.has(album.id)
    && typeof album.id === 'string' && validId.test(album.id) && validSlug(album.slug)
    && typeof album.title === 'string' && album.title.trim().length > 0 && album.title.length <= 120
    && typeof album.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(album.date)
    && Array.isArray(album.images) && album.images.length > 0 && album.images.length <= 100
    && album.images.every(isMedia))
  const chosen = []
  for (const album of candidates) {
    if (routes.has(album.slug) || owned.has(album.id)) continue
    routes.add(album.slug)
    owned.add(album.id)
    chosen.push(album)
  }
  const remote = await Promise.all(chosen.map(async (album) => {
    const aliases = (Array.isArray(album.aliases) ? album.aliases : []).filter((alias) => {
      if (!validSlug(alias) || routes.has(alias)) return false
      routes.add(alias)
      return true
    })
    const images = album.images.map(({ kind, src, width, height, order, duration, poster, mimeType }) => ({
      kind: kind === 'video' ? 'video' : 'image', src, width, height, order,
      ...(kind === 'video' && typeof duration === 'number' && duration > 0 ? { duration } : {}),
      ...(kind === 'video' && poster ? { poster } : {}),
      ...(kind === 'video' && typeof mimeType === 'string' ? { mimeType } : {}),
    }))
    return {
      slug: album.slug, aliases, title: album.title, date: album.date,
      category: typeof album.category === 'string' ? album.category.slice(0, 40) : '日常',
      excerpt: typeof album.excerpt === 'string' ? album.excerpt.slice(0, 500) : '',
      cover: images.find((media) => media.kind === 'image')?.src || '',
      images, content: '', published: true, source: 'r2', albumId: album.id,
      publicationRevision: await albumRevision({ ...album, images }),
    }
  }))
  return [...local, ...remote].sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug))
}
