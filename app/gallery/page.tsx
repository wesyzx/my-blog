import Link from 'next/link'
import GalleryList from '@/components/GalleryList'
import PageHeader from '@/components/PageHeader'
import { createPageMetadata } from '@/lib/metadata'

export const metadata = createPageMetadata({
  title: '相册',
  description: '随着快门的开启，时间被凝固下来，作为「此时此刻」的记录是不可重复的，也就成为永远。',
  path: '/gallery',
})

export default function GalleryPage() {
  return (
    <div className="page-shell gallery-page animate-fade-up">
      <PageHeader title="相册" actions={<Link href="/text/gallery" prefetch={false}>文字版</Link>} />
      <GalleryList />
    </div>
  )
}
