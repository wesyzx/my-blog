import Link from 'next/link'
import { notFound } from 'next/navigation'
import PageHeader from '@/components/PageHeader'
import { formatItemDate } from '@/lib/format'
import { getAllGalleryItems } from '@/lib/gallery'
import { createPageMetadata } from '@/lib/metadata'
import { getSayData, sayHref, sayLabel } from '@/lib/say'

export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ section: string }> }

async function getSection({ params }: Props) {
  const { section } = await params
  if (section !== 'say' && section !== 'gallery') notFound()
  return { section, title: section === 'say' ? '说说文字版' : '相册文字版' } as const
}

export async function generateMetadata(props: Props) {
  const { section, title } = await getSection(props)
  return createPageMetadata({ title, description: `轨道之外的${title}及详情索引。`, path: `/text/${section}` })
}

async function readItems(section: 'say' | 'gallery') {
  if (section === 'gallery') {
    return (await getAllGalleryItems()).map((album) => ({
      href: `/gallery/${encodeURIComponent(album.slug)}`,
      title: album.title,
      date: album.date,
      paragraphs: album.excerpt ? [album.excerpt] : [],
    }))
  }

  const data = await getSayData()
  return data?.entries.map((entry) => ({
    href: sayHref(entry.id),
    title: entry.title || sayLabel(entry),
    date: entry.date,
    paragraphs: entry.parts.map((part) => 'text' in part ? part.text : part.alt).filter(Boolean),
  })) ?? null
}

export default async function TextListPage(props: Props) {
  const { section, title } = await getSection(props)
  const items = await readItems(section)
  return (
    <div className="page-shell narrow">
      <PageHeader title={title} actions={<Link href={`/${section}`}>返回栏目</Link>} />
      {items?.length ? (
        <section className="say-list" aria-label={title}>
          {items.map((item) => (
            <article className="item" key={item.href}>
              <time className="item-time" dateTime={item.date}>{formatItemDate(item.date)}</time>
              <h2 className="item-title"><Link href={item.href} prefetch={false}>{item.title}</Link></h2>
              {item.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
            </article>
          ))}
        </section>
      ) : <div className="empty-state">{items ? '还没有记录。' : '暂时无法加载记录。'}</div>}
    </div>
  )
}
