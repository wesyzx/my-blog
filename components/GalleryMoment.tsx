import Link from 'next/link'
import type { ReactNode } from 'react'
import GalleryMosaic from './GalleryMosaic'
import type { GalleryMedia } from '@/lib/gallery'
import { GALLERY_PREVIEW_MEDIA_LIMIT, type GalleryPreview } from '@/lib/gallery-preview'
import { formatItemDate } from '@/lib/format'

function previewMedia(album: GalleryPreview): GalleryMedia[] {
  if (album.images.length > 0) {
    return album.images.slice(0, GALLERY_PREVIEW_MEDIA_LIMIT).map((media) => {
      // This video predates poster metadata in the album export.
      if (media.kind === 'video' && !media.poster && media.src.split(/[?#]/, 1)[0].endsWith('-4afc5922-cc1f-428b-b37a-dbf51609e075.mov')) {
        return { ...media, poster: '/gallery/video-posters/welcome-to-the-world.webp' }
      }
      return media
    })
  }
  return album.cover ? [{ kind: 'image', src: album.cover, width: 1600, height: 1067 }] : []
}

/**
 * Ueno 的 Moments 不是相册“卡片”，而是一段段由日期、标题和照片墙组成的记录。
 * 这里保留相册详情页入口，同时让照片在列表页就成为内容本身。
 */
export default function GalleryMoment({ album, headingLevel = 'h2', dateHeader }: {
  album: GalleryPreview
  headingLevel?: 'h2' | 'h3' | 'h4'
  dateHeader?: ReactNode
}) {
  const images = previewMedia(album)
  const href = `/gallery/${encodeURIComponent(album.slug)}`
  const Heading = headingLevel

  return (
    <article className="moment-item">
      {dateHeader ?? (
        <span className="stream-meta">
          <time className="item-time" dateTime={album.date}>{formatItemDate(album.date)}</time>
        </span>
      )}
      <Heading className="moment-title"><Link href={href}>{album.title}</Link></Heading>
      {album.excerpt && <p className="moment-excerpt">{album.excerpt}</p>}

      {images.length > 0 && (
        <GalleryMosaic images={images} title={album.title} deferVideoLoad />
      )}
    </article>
  )
}
