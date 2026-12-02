import Image from 'next/image'
import Link from 'next/link'
import Icon from '@/components/Icon'
import SayBody from '@/components/SayBody'
import { formatSayDate, SAY_COMMENTS_ANCHOR, sayHref, sayLabel } from '@/lib/say'
import type { SayEntry } from '@/lib/say-contract.mjs'
import { AUTHOR_AVATAR, AUTHOR_NAME } from '@/lib/site-branding'

export default function SayItem({ entry, origin, detail = false }: {
  entry: SayEntry
  origin: string
  detail?: boolean
}) {
  const href = sayHref(entry.id)
  const date = formatSayDate(entry.date)
  const label = sayLabel(entry)
  const timestamp = <time dateTime={entry.date}>{date}</time>

  return (
    <article className="say-item">
      <Image className="say-avatar" src={AUTHOR_AVATAR} alt="" width={40} height={40} unoptimized />
      <header className="say-author">
        <span className="say-author-name">{AUTHOR_NAME}</span>
        <div className="say-date">
          {detail ? timestamp : (
            <Link href={href} prefetch={false} aria-label={`${date} · 查看说说 · ${label}`}>{timestamp}</Link>
          )}
        </div>
      </header>
      <SayBody entry={entry} origin={origin} />
      <footer className="say-actions">
        <Link
          className="say-comment-link"
          href={`${detail ? '' : href}#${SAY_COMMENTS_ANCHOR}`}
          prefetch={false}
          aria-label={detail ? undefined : `评论 · ${date} · ${label}`}
        >
          <Icon name="message" />
          评论
        </Link>
      </footer>
    </article>
  )
}
