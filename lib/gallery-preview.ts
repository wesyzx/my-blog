import type { GalleryMeta, GalleryVideo } from './gallery'

export function galleryVideoPoster(media: GalleryVideo) {
  // This video predates poster metadata in the album export.
  if (media.poster) return media.poster
  if (media.src.split(/[?#]/, 1)[0].endsWith('-4afc5922-cc1f-428b-b37a-dbf51609e075.mov')) {
    return '/gallery/video-posters/welcome-to-the-world.webp'
  }
}

export type GalleryPreview = Pick<GalleryMeta, 'slug' | 'title' | 'date' | 'cover' | 'excerpt' | 'images'>

export const GALLERY_PREVIEW_MEDIA_LIMIT = 7
