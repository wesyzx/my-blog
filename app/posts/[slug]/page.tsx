import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getAllPosts, getPostBySlug } from '@/lib/posts'
import { isBlogImage } from '@/lib/blog-images.mjs'
import PageHeader from '@/components/PageHeader'
import { createPageMetadata } from '@/lib/metadata'
import ArtalkComments from '@/components/ArtalkComments'
import BlogImage from '@/components/BlogImage'
import ImageLightbox from '@/components/ImageLightbox'
import PostMarkdown from '@/components/PostMarkdown'
import Icon from '@/components/Icon'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const posts = await getAllPosts()
  const post = posts && getPostBySlug(posts, (await params).slug)
  if (!post) return {}
  return createPageMetadata({
    title: post.title,
    description: post.excerpt || post.title,
    path: `/posts/${encodeURIComponent(post.slug)}`,
    images: post.cover ? [post.cover] : [],
  })
}

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const allPosts = await getAllPosts()
  if (!allPosts) throw new Error('Post publication is unavailable')
  const post = getPostBySlug(allPosts, slug)
  if (!post) notFound()

  const currentIndex = allPosts.findIndex((p) => p.slug === post.slug)
  const prevPost = currentIndex > 0 ? allPosts[currentIndex - 1] : null
  const nextPost = currentIndex >= 0 && currentIndex < allPosts.length - 1 ? allPosts[currentIndex + 1] : null

  const categoryHref = `/posts?category=${encodeURIComponent(post.category)}`

  return (
    /* 内页移除作者侧栏，正文保留居中的阅读宽度。 */
    <div className="page-shell narrow article-shell animate-fade-up">
      <article className="article-detail">
        <PageHeader title={post.title} date={post.date} description={post.excerpt}>
          {(post.category || post.tags.length > 0) && (
            <div className="article-taxonomy" aria-label="文章分类与标签">
              {post.category && <Link href={categoryHref}>{post.category}</Link>}
              {post.tags.map((tag) => <span key={tag}>#{tag}</span>)}
            </div>
          )}
        </PageHeader>

        {post.cover && (
          <figure className="article-cover">
            {/^\/posts\/media\/[a-f0-9]{64}$/.test(post.cover) ? (
              // 博文附件封面走 worker 的宽度变体，别再让读者下几 MB 的原图。
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`${post.cover}?w=1080`}
                srcSet={[384, 640, 1080, 1920].map((width) => `${post.cover}?w=${width} ${width}w`).join(', ')}
                sizes="(max-width: 860px) calc(100vw - 40px), (max-width: 976px) calc(100vw - 48px), 880px"
                alt=""
                fetchPriority="high"
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              <BlogImage
                preset="banner"
                src={post.cover}
                alt=""
                fill
                unoptimized={!isBlogImage(post.cover)}
                fetchPriority="high"
                sizes="(max-width: 860px) calc(100vw - 40px), (max-width: 976px) calc(100vw - 48px), 880px"
              />
            )}
          </figure>
        )}

        <ImageLightbox className="prose">
          <PostMarkdown source={post.content} />
        </ImageLightbox>
      </article>

      <nav className="post-nav" aria-label="上一篇与下一篇">
        {prevPost ? (
          <Link href={`/posts/${encodeURIComponent(prevPost.slug)}`} className="post-nav-item prev">
            <span className="post-nav-label">← 上一篇</span>
            <span className="post-nav-title">{prevPost.title}</span>
          </Link>
        ) : (
          <div className="post-nav-item empty" />
        )}

        {nextPost ? (
          <Link href={`/posts/${encodeURIComponent(nextPost.slug)}`} className="post-nav-item next">
            <span className="post-nav-label">下一篇 →</span>
            <span className="post-nav-title">{nextPost.title}</span>
          </Link>
        ) : (
          <div className="post-nav-item empty" />
        )}
      </nav>

      <section className="comments-section">
        <h2 className="section-title">评论</h2>
        <ArtalkComments pageKey={`/posts/${post.slug}`} pageTitle={post.title} />
      </section>

      <div className="article-footer-nav">
        <Link href="/posts" className="back-link">
          <Icon name="arrow-left" />
          <span>返回文章目录</span>
        </Link>
      </div>
    </div>
  )
}
