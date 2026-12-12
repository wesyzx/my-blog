'use client'

import Image from 'next/image'
import ArtalkComments from '@/components/ArtalkComments'
import Icon from '@/components/Icon'
import SayBody from '@/components/SayBody'
import { formatSayDate, SAY_COMMENTS_ANCHOR, sayHref, sayLabel } from '@/lib/say-display'
import type { SayEntry } from '@/lib/say-contract.mjs'
import { AUTHOR_NAME, PROFILE_AVATAR } from '@/lib/site-branding'

/**
 * 一条说说。
 *
 * 列表页（detail=false）：点「评论」在条目下方就地展开评论区，不跳转到 /say/[id]；
 * 同一页只展开一条，由 SayList 持有 openId —— 一次只挂一个 Artalk 实例。
 * 详情页（detail=true）：评论区由页面自己渲染，这里只保留一个跳回评论区的锚点。
 */
export default function SayItem({ entry, detail = false, commentsOpen = false, onToggleComments, useThumbs = false }: {
  entry: SayEntry
  detail?: boolean
  /** 列表页：这条说说下方的评论区是否展开 */
  commentsOpen?: boolean
  onToggleComments?: () => void
  useThumbs?: boolean
}) {
  const href = sayHref(entry.id)
  const date = formatSayDate(entry.date)
  const label = sayLabel(entry)
  const commentsId = `say-comments-${entry.id}`
  return (
    <article className="say-item">
      <Image className="say-avatar" src={PROFILE_AVATAR} alt="" width={36} height={36} unoptimized />
      <header className="say-author">
        <span className="say-author-name">{AUTHOR_NAME}</span>
        <time className="say-date" dateTime={entry.date}>{date}</time>
      </header>
      <SayBody entry={entry} useThumbs={useThumbs} />
      <footer className="say-actions">
        {detail ? (
          <a className="say-comment-link" href={`#${SAY_COMMENTS_ANCHOR}`}>
            <Icon name="message" />
            评论
          </a>
        ) : (
          <button
            type="button"
            className="say-comment-link"
            aria-expanded={commentsOpen}
            aria-controls={commentsId}
            aria-label={`评论 · ${date} · ${label}`}
            onClick={onToggleComments}
          >
            <Icon name="message" />
            {commentsOpen ? '收起评论' : '评论'}
          </button>
        )}
      </footer>
      {detail ? null : (
        <div className="say-comment-inline" id={commentsId} hidden={!commentsOpen}>
          {commentsOpen ? <ArtalkComments pageKey={href} pageTitle={entry.title || label} /> : null}
        </div>
      )}
    </article>
  )
}
