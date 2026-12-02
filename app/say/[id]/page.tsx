import Link from 'next/link'
import { notFound } from 'next/navigation'
import ArtalkComments from '@/components/ArtalkComments'
import SayBody from '@/components/SayBody'
import { createPageMetadata } from '@/lib/metadata'
import { formatSayDate, getSayData, SAY_COMMENTS_ANCHOR, sayExcerpt, sayHref, sayImageUrl, sayLabel } from '@/lib/say'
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
    title: entry.title || sayLabel(entry),
    description: sayExcerpt(entry) || entry.title || sayLabel(entry),
    path: sayHref(entry.id),
    images: image && 'image' in image ? [sayImageUrl(origin, image.image)] : [],
  })
}

export default async function SayDetailPage(props: Props) {
  const data = await getEntry(props)
  return (
    <div className="page-shell narrow article-shell animate-fade-up">
      {data ? (
        <>
          <article className="article-detail">
            <h1 className="sr-only">说说</h1>
            <SayBody entry={data.entry} origin={data.origin} />
            <footer className="say-meta">
              <time dateTime={data.entry.date}>{formatSayDate(data.entry.date)}</time>
            </footer>
          </article>
          <section id={SAY_COMMENTS_ANCHOR} className="comments-section say-comments" aria-labelledby="say-comments-title" tabIndex={-1}>
            <h2 id="say-comments-title" className="section-title">评论</h2>
            <ArtalkComments pageKey={sayHref(data.entry.id)} pageTitle={data.entry.title || sayLabel(data.entry)} />
          </section>
        </>
      ) : <div className="empty-state">暂时无法加载这条说说。</div>}
      <div className="article-footer-nav">
        <Link href="/say" prefetch={false} className="back-link">返回说说</Link>
      </div>
    </div>
  )
}
