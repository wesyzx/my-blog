import ImageLightbox from '@/components/ImageLightbox'
import MarkdownImage from '@/components/MarkdownImage'
import { sayImageUrl } from '@/lib/say-display'
import type { SayEntry } from '@/lib/say-contract.mjs'

export function SayImage({ src, alt }: { src: string; alt: string }) {
  const preview = /^\/say\/media\/[a-f0-9]{64}$/.test(src) ? `${src}?w=640` : src
  return <MarkdownImage src={preview} alt={alt} unoptimized data-lightbox-src={src} />
}

export default function SayBody({ entry }: { entry: SayEntry }) {
  return (
    <ImageLightbox className="prose say-body">
      {entry.parts.map((part, index) => 'text' in part
        ? <p key={index}>{part.text}</p>
        : <SayImage key={index} src={sayImageUrl(part.image)} alt={part.alt || '说说配图'} />)}
    </ImageLightbox>
  )
}
