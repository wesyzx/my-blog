import { createPageMetadata } from '@/lib/metadata'
import HomePage from '@/components/HomePage'

export const dynamic = 'force-dynamic'

export const metadata = createPageMetadata({
  title: '轨道之外',
  description: '把日子写下来，等它们慢慢发光。这里有正在进行的事，也有已经走过的路。',
  path: '/',
})

export default function Home() {
  return <HomePage />
}
