import { getAllGalleryItems } from '@/lib/gallery'
import { GALLERY_PREVIEW_MEDIA_LIMIT, type GalleryPreview } from '@/lib/gallery-preview'
import { listResponse } from '@/lib/live-list'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const albums = await getAllGalleryItems(false, request.headers.get('host') === 'guanyan.me')
  return listResponse(request, albums, 8, ({ slug, title, date, cover, excerpt, images }): GalleryPreview => ({
    slug, title, date, cover, excerpt, images: images.slice(0, GALLERY_PREVIEW_MEDIA_LIMIT),
  }))
}
