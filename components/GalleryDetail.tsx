'use client'

import Link from 'next/link'
import type { GalleryItem } from '@/lib/gallery'
import Icon from './Icon'
import PageHeader from './PageHeader'
import ArtalkComments from './ArtalkComments'
import GalleryMosaic from './GalleryMosaic'
import type { SayEntry } from '@/lib/say-contract.mjs'
import { formatGalleryDate } from '@/lib/format'

export default function GalleryDetail({ album, relatedSay = [] }: { album: GalleryItem; relatedSay?: SayEntry[] }) {
  return (
    <div className="page-shell gallery-page animate-fade-up" data-gallery-revision={album.publicationRevision}>
      <PageHeader title={album.title} date={album.date} dateLabel={formatGalleryDate(album.date)} description={album.excerpt} />
      {album.images.length > 0 ? (
        <GalleryMosaic images={album.images} title={album.title} />
      ) : (
        <div className="empty-state">本相册暂无内容。</div>
      )}
      {relatedSay.length > 0 && <nav className="gallery-related" aria-label="关联说说"><span>相关说说</span>{relatedSay.map((entry) => <Link key={entry.id} href={`/say/${entry.id}`}>{entry.title || '查看说说'} ↗</Link>)}</nav>}
      <section className="comments-section">
        <h2 className="section-title">评论</h2>
        <ArtalkComments pageKey={`/gallery/${album.aliases?.[0] || album.slug}`} pageTitle={album.title} />
      </section>
      <div className="gallery-back">
        <Link href="/gallery" className="back-link">
          <Icon name="arrow-left" />
          <span>返回相册</span>
        </Link>
      </div>
    </div>
  )
}
