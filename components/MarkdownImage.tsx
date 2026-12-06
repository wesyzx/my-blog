import { getImageProps } from 'next/image'
import { BLOG_IMAGE_WIDTHS, blogImageUrl, isBlogImage } from '@/lib/blog-images.mjs'
import type { ComponentProps } from 'react'

type MarkdownImageProps = ComponentProps<'img'> & { 'data-lightbox-src'?: string; unoptimized?: boolean }

// 博文附件：同一份原图由 img worker 现转 WebP，按宽度出变体。
const POST_MEDIA = /^\/posts\/media\/[a-f0-9]{64}$/
const POST_MEDIA_WIDTHS = [384, 640, 1080, 1920]
const CONTENT_SIZES = '(max-width: 860px) calc(100vw - 40px), (max-width: 976px) calc(100vw - 48px), 880px'

export default function MarkdownImage({ src, alt = '', unoptimized = false, ...props }: MarkdownImageProps) {
  let preview: Partial<ComponentProps<'img'>> = {}
  if (!unoptimized && typeof src === 'string' && POST_MEDIA.test(src) && !props.srcSet) {
    preview = {
      src: `${src}?w=1080`,
      srcSet: POST_MEDIA_WIDTHS.map((width) => `${src}?w=${width} ${width}w`).join(', '),
      sizes: props.sizes || CONTENT_SIZES,
    }
  } else if (!unoptimized && typeof src === 'string' && isBlogImage(src) && !props.srcSet) {
    preview = {
      src: blogImageUrl(src, { preset: 'fit' }),
      srcSet: BLOG_IMAGE_WIDTHS.map((width) => `${blogImageUrl(src, { preset: 'fit', width })} ${width}w`).join(', '),
      sizes: props.sizes || '(max-width: 860px) calc(100vw - 40px), (max-width: 976px) calc(100vw - 48px), 880px',
    }
  } else if (!unoptimized && typeof src === 'string' && URL.canParse(src, 'https://guanyan.me')) {
    const url = new URL(src, 'https://guanyan.me')
    if (url.protocol === 'https:' && url.hostname.endsWith('.guanyan.me') && !props.srcSet) {
      const { props: optimized } = getImageProps({
        src,
        alt,
        width: Number(props.width) || 1600,
        height: Number(props.height) || 1000,
        sizes: props.sizes || '(max-width: 860px) calc(100vw - 40px), (max-width: 976px) calc(100vw - 48px), 880px',
      })
      preview = { src: optimized.src, srcSet: optimized.srcSet, sizes: optimized.sizes }
    }
  }

  const lightboxSource = props['data-lightbox-src'] || (preview.src && typeof src === 'string' ? src : undefined)

  // Keep historical images' intrinsic layout: only responsive URLs are swapped here.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      loading="lazy"
      decoding="async"
      {...props}
      src={src}
      alt={alt}
      {...preview}
      data-lightbox-src={typeof lightboxSource === 'string' ? blogImageUrl(lightboxSource, { preset: 'full' }) : undefined}
    />
  )
}
