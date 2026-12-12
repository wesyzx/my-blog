import ImageLightbox from '@/components/ImageLightbox'
import MarkdownImage from '@/components/MarkdownImage'
import { sayImageUrl } from '@/lib/say-display'
import { thumbSources } from '@/lib/thumbs.mjs'
import type { SayEntry } from '@/lib/say-contract.mjs'

export function SayImage({ src, alt, useThumbs = false }: { src: string; alt: string; useThumbs?: boolean }) {
  const thumbs = useThumbs ? thumbSources(src) : null
  return <MarkdownImage src={thumbs?.src ?? src} srcSet={thumbs?.srcSet} sizes="(max-width: 860px) calc(100vw - 40px), 880px" alt={alt} unoptimized data-lightbox-src={src} />
}

export default function SayBody({ entry, useThumbs = false }: { entry: SayEntry; useThumbs?: boolean }) {
  return (
    <ImageLightbox className="prose say-body">
      {entry.parts.map((part, index) => 'text' in part
        ? <p key={index}>{part.text}</p>
        : <SayImage key={index} src={sayImageUrl(part.image)} alt={part.alt || '说说配图'} useThumbs={useThumbs} />)}
    </ImageLightbox>
  )
}
