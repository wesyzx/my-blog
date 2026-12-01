import Link from 'next/link'
import PageHeader from '@/components/PageHeader'
import SayBody from '@/components/SayBody'
import { formatItemDate } from '@/lib/format'
import { createPageMetadata } from '@/lib/metadata'
import { getSayData } from '@/lib/say'

export const dynamic = 'force-dynamic'
export const metadata = createPageMetadata({ title: '说说', description: '随手记下的日常。', path: '/say' })

export default async function SayPage() {
  const data = await getSayData()
  return (
    <div className="page-shell narrow animate-fade-up">
      <PageHeader title="说说" />
      {data?.entries.length ? (
        <div className="home-stream">
          {data.entries.map((entry) => (
            <article className="item stream-item" key={entry.id}>
              <h2 className={entry.title ? 'item-title' : 'item-time'}>
                <Link href={`/say/${entry.id}`} prefetch={false}>
                  {entry.title && <>{entry.title} · </>}
                  <time dateTime={entry.date}>{formatItemDate(entry.date)}</time>
                </Link>
              </h2>
              <SayBody entry={entry} origin={data.origin} />
            </article>
          ))}
        </div>
      ) : <div className="empty-state">{data ? '还没有说说。' : '暂时无法加载说说。'}</div>}
    </div>
  )
}
