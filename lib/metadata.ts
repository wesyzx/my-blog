import type { Metadata } from 'next'

export const SITE_NAME = '轨道之外'
export const SITE_URL = 'https://guanyan.me'

export const homeMetadata = createPageMetadata({
  title: SITE_NAME,
  description: '把日子写下来，等它们慢慢发光。这里有正在进行的事，也有已经走过的路。',
  path: '/',
})

interface PageMetadataOptions {
  title: string
  description: string
  path: string
  images?: string[]
  noIndex?: boolean
}

export function createPageMetadata({ title, description, path, images = [], noIndex = false }: PageMetadataOptions): Metadata {
  const url = new URL(path, SITE_URL).toString()
  const socialImages = images.length > 0 ? images : undefined

  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url,
      siteName: SITE_NAME,
      locale: 'zh_CN',
      type: 'website',
      images: socialImages,
    },
    twitter: {
      card: socialImages ? 'summary_large_image' : 'summary',
      title,
      description,
      images: socialImages,
    },
    robots: noIndex ? { index: false, follow: false } : undefined,
  }
}
