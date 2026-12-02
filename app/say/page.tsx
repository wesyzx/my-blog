import Link from 'next/link'
import PageHeader from '@/components/PageHeader'
import SayBody from '@/components/SayBody'
import { createPageMetadata } from '@/lib/metadata'
import { formatSayDate, getSayData, SAY_COMMENTS_ANCHOR, sayHref, sayLabel } from '@/lib/say'

export const dynamic = 'force-dynamic'
export const metadata = createPageMetadata({ title: '说说', description: '随手记下的日常。', path: '/say' })

export default async function SayPage() {
  const data = await getSayData()
  return (
    <div className="page-shell narrow animate-fade-up">
      <PageHeader title="说说" />
      {data?.entries.length ? (
        <div className="say-list">
          {data.entries.map((entry) => {
            const href = sayHref(entry.id)
            const date = formatSayDate(entry.date)
            const label = sayLabel(entry)
            return (
              <article className="say-item" key={entry.id}>
                <SayBody entry={entry} origin={data.origin} />
                <footer className="say-meta">
                  <Link href={href} prefetch={false} aria-label={`${date} · 查看说说 · ${label}`}>
                    <time dateTime={entry.date}>{date}</time>
                  </Link>
                  <Link href={`${href}#${SAY_COMMENTS_ANCHOR}`} prefetch={false} aria-label={`评论 · ${date} · ${label}`}>
                    评论
                  </Link>
                </footer>
              </article>
            )
          })}
        </div>
      ) : <div className="empty-state">{data ? '还没有说说。' : '暂时无法加载说说。'}</div>}
    </div>
  )
}
