import Link from 'next/link'
import ContentImage from '@/components/ContentImage'
import GalleryMoment from '@/components/GalleryMoment'
import ImageLightbox from '@/components/ImageLightbox'
import PostCover from '@/components/PostCover'
import { SayImage } from '@/components/SayBody'
import { formatHomeDate, formatItemDate } from '@/lib/format'
import { formatSayDate } from '@/lib/say'
import type { SiteUpdate } from '@/lib/site-updates'

const LABELS: Record<SiteUpdate['kind'], string> = {
  post: '博文',
  gallery: '相册',
  food: '美食',
  say: '说说',
}

type HeadingLevel = 'h2' | 'h3' | 'h4'

function StreamItem({ update, headingLevel, sizes, isHome }: {
  update: SiteUpdate
  headingLevel: HeadingLevel
  sizes?: string
  isHome: boolean
}) {
  const Heading = headingLevel
  const homeDate = isHome ? (
    <time className="item-time" dateTime={update.date}>{formatHomeDate(update.date)}</time>
  ) : undefined

  if (update.kind === 'gallery' && update.album) {
    return <GalleryMoment album={update.album} headingLevel={headingLevel} dateHeader={homeDate} />
  }
  if (update.kind === 'say') {
    return (
      <article className="item stream-item stream-say">
        {homeDate}
        <Heading className="say-preview">
          <Link href={update.href} prefetch={false}>{update.title}</Link>
        </Heading>
        {update.cover && (
          <ImageLightbox className="prose say-body">
            <SayImage src={update.cover} alt={update.coverAlt || '说说配图'} />
          </ImageLightbox>
        )}
        {!isHome && (
          <footer className="say-meta">
            <time dateTime={update.date}>{formatSayDate(update.date)}</time>
            <span>{LABELS.say}</span>
          </footer>
        )}
      </article>
    )
  }

  if (update.kind === 'post' && update.cover) {
    return (
      <article className="item stream-item stream-post">
        {homeDate}
        {isHome && (
          <Heading className="item-title"><Link href={update.href}>{update.title}</Link></Heading>
        )}
        <PostCover
          src={update.cover}
          title={update.title}
          date={update.date}
          href={update.href}
          label={LABELS.post}
          headingLevel={headingLevel}
          showCopy={!isHome}
          sizes={sizes}
        />
        {update.detail && <p className="item-subtitle">{update.detail}</p>}
      </article>
    )
  }

  return (
    <article className={`item stream-item stream-${update.kind}`}>
      {homeDate ?? (
        <span className="stream-meta">
          <time className="item-time" dateTime={update.date}>{formatItemDate(update.date)}</time>
          <span>{LABELS[update.kind]}</span>
        </span>
      )}
      <Heading className="item-title">
        <Link href={update.href}>{update.title}</Link>
      </Heading>
      {update.detail && <p className="item-subtitle">{update.detail}</p>}
      {update.cover && (
        <ContentImage src={update.cover} alt={update.title} fit={update.kind === 'food' ? 'cover' : 'contain'} sizes={sizes} />
      )}
    </article>
  )
}

export default function ContentStream({ updates, headingLevel = 'h2', sizes, variant = 'archive' }: {
  updates: SiteUpdate[]
  headingLevel?: HeadingLevel
  sizes?: string
  variant?: 'archive' | 'home'
}) {
  const isHome = variant === 'home'
  return (
    <div className={isHome ? 'home-stream home-stream--recent' : 'home-stream'}>
      {updates.map((update) => (
        <StreamItem key={update.id} update={update} headingLevel={headingLevel} sizes={sizes} isHome={isHome} />
      ))}
    </div>
  )
}
