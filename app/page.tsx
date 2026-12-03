import { Suspense } from 'react'
import ArchiveHeatmap from '@/components/ArchiveHeatmap'
import ContentStream from '@/components/ContentStream'
import OrbitHero from '@/components/OrbitHero'
import { itemDateKey } from '@/lib/format'
import { createPageMetadata } from '@/lib/metadata'
import { getAllPosts } from '@/lib/posts'
import { getAllGalleryItems } from '@/lib/gallery'
import { getSayData } from '@/lib/say'
import { getAllSiteUpdates } from '@/lib/site-updates'

export const dynamic = 'force-dynamic'

export const metadata = createPageMetadata({
  title: '轨道之外',
  description: '把日子写下来，等它们慢慢发光。这里有正在进行的事，也有已经走过的路。',
  path: '/',
})

async function HomeUpdates() {
  const [posts, say, albums] = await Promise.all([getAllPosts(), getSayData(), getAllGalleryItems()])
  const updates = getAllSiteUpdates(posts ?? [], albums, say)
    .filter(({ kind }) => kind === 'post' || kind === 'say' || kind === 'gallery')
    .sort((left, right) => itemDateKey(right.date).localeCompare(itemDateKey(left.date)))
  const latest = updates.slice(0, 16)

  return (
    <>
      <div className="home-masthead">
        <ArchiveHeatmap updates={updates} variant="home" />
      </div>
      {latest.length > 0 ? (
        <ContentStream updates={latest} variant="home" />
      ) : (
        <div className="empty-state">新的记录正在路上。</div>
      )}
    </>
  )
}

export default function Home() {
  return (
    <div className="home-shell animate-fade-up">
      <OrbitHero />
      <Suspense fallback={
        <div className="home-updates-loading" role="status">正在加载最近动态…</div>
      }>
        <HomeUpdates />
      </Suspense>
    </div>
  )
}
