import Link from 'next/link'
import { notFound } from 'next/navigation'
import PageHeader from '@/components/PageHeader'
import SayBody from '@/components/SayBody'
import { createPageMetadata } from '@/lib/metadata'
import { getSayData, sayExcerpt, sayImageUrl } from '@/lib/say'
import { SAY_ID } from '@/lib/say-contract.mjs'

export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }> }

async function getEntry({ params }: Props) {
  const { id } = await params
  if (!SAY_ID.test(id)) notFound()
  const data = await getSayData()
  if (!data) return null
  const entry = data.entries.find((entry) => entry.id === id)
  if (!entry) notFound()
  return { entry, origin: data.origin }
}

export async function generateMetadata(props: Props) {
  const data = await getEntry(props)
  if (!data) return { title: '说说', robots: { index: false } }
  const { entry, origin } = data
  const image = entry.parts.find((part) => 'image' in part)
  return createPageMetadata({
    title: entry.title || '说说',
    description: sayExcerpt(entry) || entry.title || '说说',
    path: `/say/${entry.id}`,
    images: image && 'image' in image ? [sayImageUrl(origin, image.image)] : [],
  })
}

export default async function SayDetailPage(props: Props) {
  const data = await getEntry(props)
  return (
    <div className="page-shell narrow article-shell animate-fade-up">
      {data ? (
        <article className="article-detail">
          <PageHeader title={data.entry.title || '说说'} date={data.entry.date} />
          <SayBody entry={data.entry} origin={data.origin} />
        </article>
      ) : <div className="empty-state">暂时无法加载这条说说。</div>}
      <div className="article-footer-nav">
        <Link href="/say" prefetch={false} className="back-link">返回说说</Link>
      </div>
    </div>
  )
}
