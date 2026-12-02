import Link from 'next/link'
import { notFound } from 'next/navigation'
import ArtalkComments from '@/components/ArtalkComments'
import SayItem from '@/components/SayItem'
import { createPageMetadata, SITE_URL } from '@/lib/metadata'
import { getSayData, SAY_COMMENTS_ANCHOR, sayExcerpt, sayHref, sayImageUrl, sayLabel } from '@/lib/say'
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
  return entry
}

export async function generateMetadata(props: Props) {
  const entry = await getEntry(props)
  if (!entry) return { title: '说说', robots: { index: false } }
  const image = entry.parts.find((part) => 'image' in part)
  return createPageMetadata({
    title: entry.title || sayLabel(entry),
    description: sayExcerpt(entry) || entry.title || sayLabel(entry),
    path: sayHref(entry.id),
    images: image && 'image' in image ? [new URL(sayImageUrl(image.image), SITE_URL).href] : [],
  })
}

export default async function SayDetailPage(props: Props) {
  const entry = await getEntry(props)
  return (
    <div className="page-shell narrow article-shell animate-fade-up">
      {entry ? (
        <>
          <h1 className="sr-only">说说</h1>
          <SayItem entry={entry} detail />
          <section id={SAY_COMMENTS_ANCHOR} className="comments-section say-comments" aria-labelledby="say-comments-title" tabIndex={-1}>
            <h2 id="say-comments-title" className="section-title">评论</h2>
            <ArtalkComments pageKey={sayHref(entry.id)} pageTitle={entry.title || sayLabel(entry)} />
          </section>
        </>
      ) : <div className="empty-state">暂时无法加载这条说说。</div>}
      <div className="article-footer-nav">
        <Link href="/say" prefetch={false} className="back-link">返回说说</Link>
      </div>
    </div>
  )
}
