import Link from 'next/link'
import PageHeader from '@/components/PageHeader'
import SayList from '@/components/SayList'
import { createPageMetadata } from '@/lib/metadata'

export const metadata = createPageMetadata({ title: '说说', description: '随手记下的日常。', path: '/say' })

export default function SayPage() {
  return (
    <div className="page-shell narrow animate-fade-up">
      <PageHeader title="说说" actions={<Link href="/text/say" prefetch={false}>文字版</Link>} />
      <SayList />
    </div>
  )
}
