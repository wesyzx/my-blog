import PageHeader from '@/components/PageHeader'
import SayItem from '@/components/SayItem'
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
        <div className="say-list">
          {data.entries.map((entry) => <SayItem entry={entry} origin={data.origin} key={entry.id} />)}
        </div>
      ) : <div className="empty-state">{data ? '还没有说说。' : '暂时无法加载说说。'}</div>}
    </div>
  )
}
