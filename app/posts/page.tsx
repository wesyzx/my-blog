import { Suspense } from 'react'
import Link from 'next/link'
import { getAllPosts } from '@/lib/posts'
import PostCard from '@/components/PostCard'
import Icon from '@/components/Icon'
import PageHeader from '@/components/PageHeader'
import { createPageMetadata } from '@/lib/metadata'

const POSTS_PER_PAGE = 10
export const dynamic = 'force-dynamic'

export const metadata = createPageMetadata({
  title: '博文',
  description: '关于技术、生活与一路所见的文章归档。',
  path: '/posts',
})

type PostsPageProps = { searchParams: Promise<{ category?: string; page?: string }> }

export default function PostsPage({ searchParams }: PostsPageProps) {
  return (
    <div className="home-shell posts-shell animate-fade-up">
      <PageHeader title="博文" className="posts-page-header" actions={
        <Suspense fallback={null}>
          <PostCategories searchParams={searchParams} />
        </Suspense>
      } />
      <Suspense fallback={<div className="empty-state" role="status">正在加载博文…</div>}>
        <PostList searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function PostCategories({ searchParams }: PostsPageProps) {
  const [params, posts] = await Promise.all([searchParams, getAllPosts()])
  const category = params.category ?? ''
  const categories = ['全部', ...new Set((posts ?? []).map((post) => post.category).filter((item) => item !== '全部'))]
  if (categories.length < 2) return null

  return (
    <nav className="category-filter" aria-label="文章分类">
      <div className="category-links">
        {categories.map((item) => {
          const value = item === '全部' ? '' : item
          return (
            <Link key={item} href={value ? `/posts?category=${encodeURIComponent(value)}` : '/posts'} className={category === value ? 'active' : ''} aria-current={category === value ? 'page' : undefined}>
              {item}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

async function PostList({ searchParams }: PostsPageProps) {
  const [params, posts] = await Promise.all([searchParams, getAllPosts()])
  const category = params.category ?? ''
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1)
  const filtered = (posts ?? []).filter((post) => !category || post.category === category)
  const totalPages = Math.max(1, Math.ceil(filtered.length / POSTS_PER_PAGE))
  const page = Math.min(requestedPage, totalPages)
  const pagedPosts = filtered.slice((page - 1) * POSTS_PER_PAGE, page * POSTS_PER_PAGE)

  const pageHref = (nextPage: number) => {
    const query = new URLSearchParams()
    if (category) query.set('category', category)
    if (nextPage > 1) query.set('page', String(nextPage))
    return query.size ? `/posts?${query}` : '/posts'
  }

  return (
    <>
      <section className="post-list" aria-label="文章列表">
        {pagedPosts.length > 0 ? (
          pagedPosts.map((post) => (
            <PostCard key={post.slug} post={post} />
          ))
        ) : (
          <div className="empty-state">{posts ? (category ? '这个分类还没有文章。' : '还没有博文。') : '暂时无法加载博文。'}</div>
        )}
      </section>

      {totalPages > 1 && (
        <nav className="pagination" aria-label="文章分页">
          {page > 1 ? <Link href={pageHref(page - 1)}><Icon name="arrow-left" />上一页</Link> : <span />}
          <span>第 {page} / {totalPages} 页</span>
          {page < totalPages ? <Link href={pageHref(page + 1)}>下一页<Icon name="arrow-right" /></Link> : <span />}
        </nav>
      )}
    </>
  )
}
