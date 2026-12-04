import type { GalleryMeta } from './gallery'

export type GalleryPreview = Pick<GalleryMeta, 'slug' | 'title' | 'date' | 'cover' | 'excerpt' | 'images'>

export const GALLERY_PREVIEW_MEDIA_LIMIT = 7
