import { headers } from 'next/headers'
import { getGalleryBySlug } from '@/lib/gallery'
import { notFound, permanentRedirect } from 'next/navigation'
import GalleryDetail from '@/components/GalleryDetail'
import { createPageMetadata } from '@/lib/metadata'
import { getSayData } from '@/lib/say'

export const dynamic = 'force-dynamic'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const item = await getGalleryBySlug(slug, (await headers()).get('host') === 'guanyan.me')
  if (!item) return {}
  return createPageMetadata({
    title: `${item.title} - 相册`,
    description: item.excerpt || `${item.title}相册`,
    path: `/gallery/${encodeURIComponent(item.slug)}`,
    images: item.cover
      ? [item.cover]
      : item.images.filter((media) => media.kind !== 'video').slice(0, 1).map((media) => media.src),
  })
}

export default async function GalleryDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const album = await getGalleryBySlug(slug, (await headers()).get('host') === 'guanyan.me')
  if (!album) notFound()
  if (decodeURIComponent(slug) !== album.slug) permanentRedirect(`/gallery/${encodeURIComponent(album.slug)}`)

  const say = album.relatedSayIds?.length ? await getSayData() : null
  const relatedSay = say?.entries.filter((entry) => album.relatedSayIds?.includes(entry.id)) ?? []
  return <GalleryDetail album={album} relatedSay={relatedSay} />
}
