'use client'

import type { GalleryPreview } from '@/lib/gallery-preview'
import GalleryMoment from './GalleryMoment'
import LiveList from './LiveList'

export default function GalleryList() {
  return (
    <LiveList<GalleryPreview> endpoint="/api/gallery/list" label="相册" empty="还没有相册。">
      {(albums) => (
        <div className="moment-list">
          {albums.map((album) => <GalleryMoment album={album} key={album.slug} />)}
        </div>
      )}
    </LiveList>
  )
}
