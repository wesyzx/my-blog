import Image from 'next/image'
import Link from 'next/link'
import ArchiveHeatmap from '@/components/ArchiveHeatmap'
import { formatGalleryDate, itemDateKey } from '@/lib/format'
import { getAllPosts, getPostsOrigin } from '@/lib/posts'
import { getAllGalleryItemsWithStatus } from '@/lib/gallery'
import { galleryVideoPoster } from '@/lib/gallery-preview'
import { getSayData, getSayOrigin, sayExcerpt, sayImageUrl } from '@/lib/say'
import { getAllSiteUpdates } from '@/lib/site-updates'
import { getShelfData, getShelfOrigin, isLiveShelf } from '@/lib/shelf'
import { getWorkoutsData } from '@/lib/workouts'
import { thumbSources } from '@/lib/thumbs.mjs'

function HomeSayImage({ digest, alt, small = false, split = false }: {
  digest: string; alt: string; small?: boolean; split?: boolean
}) {
  const src = sayImageUrl(digest)
  const dimensions = small ? { width: 48, height: 48 } : { width: 320, height: 240 }
  const thumbs = process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1' ? thumbSources(src) : null
  if (!thumbs) return <Image src={src} alt={alt} {...dimensions} unoptimized />
  const sizes = small ? '48px' : split ? '(max-width: 720px) 46vw, 202px' : '(max-width: 720px) 92vw, 404px'
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...thumbs} {...dimensions} sizes={sizes} alt={alt} loading="lazy" decoding="async" />
}

function dateLabel(date: string) { const key = itemDateKey(date); return key ? key.replace(/-/g, '.') : date }
function shanghaiDate(date: string) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(date)) }
function durationLabel(seconds: number) {
  const rounded = Math.round(seconds)
  const minutes = Math.floor(rounded / 60)
  const remaining = rounded % 60
  return minutes ? `${minutes} 分 ${remaining} 秒` : `${remaining} 秒`
}
function workoutType(type: string) { return ({ Run: '跑步', Ride: '骑行', Swim: '游泳', Hike: '徒步', Walk: '步行', Stairs: '爬楼', Stretch: '拉伸', JumpRope: '跳绳', Workout: '训练' } as Record<string, string>)[type] ?? '运动' }
function shelfKindLabel(kind: string) { return kind === 'book' ? '书籍' : kind === 'tv' ? '剧集' : '电影' }
const retryHref = '/?home_retry=1'

function RetryLink() { return <Link href={retryHref}>重新加载</Link> }
function Unavailable({ label }: { label: string }) { return <p className="empty-state" role="status">{label}暂不可用，<RetryLink />。</p> }
function Section({ id, title, href, children }: { id: string; title: string; href: string; children: React.ReactNode }) {
  return <section className="home-section" aria-labelledby={id}><header className="home-section-heading"><h2 id={id}>{title}</h2><Link href={href} className="home-more">全部{title} <span aria-hidden="true">↗</span></Link></header>{children}</section>
}

function homeReader<T>(load: (fresh?: boolean) => Promise<T>, valid: (data: T) => boolean) {
  const cached: Partial<Record<'apex' | 'default', { value: T; expires: number }>> = {}
  return async (fresh = false, apexCache = false) => {
    if (fresh || (!apexCache && process.env.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1')) return load(fresh)
    const scope = apexCache ? 'apex' : 'default'
    const start = Date.now()
    const current = cached[scope]
    if (current && start < current.expires) return current.value
    const value = await load(false)
    const expires = start + 15_000
    if (valid(value) && expires > (cached[scope]?.expires ?? 0)) cached[scope] = { value, expires }
    return value
  }
}

const homePosts = homeReader(getAllPosts, data => data !== null)
const homeSay = homeReader(getSayData, data => data !== null)
const homeShelf = homeReader(getShelfData, isLiveShelf)
const homeWorkouts = homeReader(getWorkoutsData, result => result.ok)

type HomePageOptions = { fresh?: boolean; apexCache?: boolean }

async function HomeContent({ fresh = false, apexCache = false }: HomePageOptions) {
  const [posts, say, galleryResult, shelf, workouts] = await Promise.all([
    homePosts(fresh, apexCache),
    homeSay(fresh, apexCache),
    getAllGalleryItemsWithStatus(fresh, apexCache),
    homeShelf(fresh, apexCache),
    homeWorkouts(fresh, apexCache),
  ])
  const albums = galleryResult.items
  const postsOk = posts !== null || getPostsOrigin() === null
  const sayOk = say !== null || (process.env.NODE_ENV !== 'production' && getSayOrigin() === null)
  const galleryOk = galleryResult.ok
  const shelfOk = getShelfOrigin() === null || isLiveShelf(shelf)
  const workoutsOk = workouts.ok
  if (!postsOk && !sayOk && !galleryOk && !shelfOk && !workoutsOk) {
    return <main className="home-degraded" role="alert"><h1>首页暂时无法更新</h1><p>公开内容源暂时不可用，本页没有复用可能已撤稿的旧内容。</p><p><RetryLink /></p></main>
  }
  const updates = getAllSiteUpdates(posts ?? [], albums, say).filter(({ kind }) => kind === 'post' || kind === 'say' || kind === 'gallery')
  const endDate = new Date(); const startDate = new Date(endDate); startDate.setUTCDate(endDate.getUTCDate() - 364)
  const visibleUpdates = updates.filter((item) => { const date = itemDateKey(item.date); return date >= startDate.toISOString().slice(0, 10) && date <= endDate.toISOString().slice(0, 10) })
  const recentSay = say?.entries.slice(0, 3) ?? []
  const [featuredSay, ...olderSay] = recentSay.map((entry, index) => {
    const images = entry.parts.filter((part): part is { image: string; alt: string } => 'image' in part)
    const image = images[0]
    const label = sayExcerpt(entry) || entry.title || image?.alt || '图片说说'
    const isFresh = index === 0
    return <Link className={`home-say-item${isFresh ? ' home-say-item--fresh' : ' home-say-item--short'}${isFresh && images.length ? ' home-say-item--with-image' : ''}`} href={`/say/${entry.id}`} aria-label={`${dateLabel(entry.date)} ${label}`} key={entry.id}>
      {isFresh ? <><span className="home-say-copy"><time dateTime={entry.date}>{dateLabel(entry.date).slice(5)}</time><span>{label}</span></span>{images.length > 0 && <span className={`home-say-images home-say-images--${Math.min(images.length, 3)}`} aria-label={`${images.length} 张配图`}>{images.slice(0, 3).map((part, imageIndex) => <HomeSayImage key={part.image + imageIndex} digest={part.image} split={images.length > 1} alt={part.alt || '说说配图'} />)}</span>}</> : <><time dateTime={entry.date}>{dateLabel(entry.date).slice(5)}</time><span>{label}</span>{image && <HomeSayImage small digest={image.image} alt={image.alt || '说说配图'} />}</>}
    </Link>
  })
  const recentAlbums = albums.slice(0, 2)
  const now = new Date(); const nowShanghai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).formatToParts(now); const monthPrefix = `${nowShanghai.find((part) => part.type === 'year')?.value}-${nowShanghai.find((part) => part.type === 'month')?.value}`
  const activities = workouts.ok ? workouts.data.activities : []; const monthActivities = activities.filter((item) => shanghaiDate(item.startedAt).startsWith(monthPrefix))
  const shelfKinds = ['book', 'tv', 'movie'] as const
  const featuredShelfItems = shelfKinds.flatMap((kind) => {
    const item = shelf.items.find((entry) => entry.kind === kind)
    return item ? [item] : []
  })
  const shelfItems = [...featuredShelfItems, ...shelf.items.filter((item) => item.kind !== 'music' && !featuredShelfItems.includes(item))].slice(0, 3)
  return <>
    <div className="home-masthead"><ArchiveHeatmap updates={visibleUpdates} variant="home" /></div>
    {!postsOk ? <Section id="posts-title" title="博文" href="/posts"><Unavailable label="博文" /></Section> : posts && posts.length > 0 && <Section id="posts-title" title="博文" href="/posts"><div className="home-posts">{posts.slice(0, 3).map((post) => <article key={post.slug}><time dateTime={post.date}>{dateLabel(post.date)}</time><h3><Link href={`/posts/${encodeURIComponent(post.slug)}`}>{post.title}</Link></h3>{post.excerpt && <p>{post.excerpt}</p>}</article>)}</div></Section>}
    {!sayOk ? <Section id="say-title" title="说说" href="/say"><Unavailable label="说说" /></Section> : <Section id="say-title" title="说说" href="/say"><div className="home-say">
      {featuredSay}
      {olderSay.length > 0 && <div className="home-say-list">{olderSay}</div>}
      {!featuredSay && <p className="empty-state">暂时还没有公开说说。</p>}
    </div></Section>}
    {!galleryOk ? <Section id="album-title" title="相册" href="/gallery"><Unavailable label="相册" /></Section> : <Section id="album-title" title="相册" href="/gallery"><div className="home-albums">{recentAlbums.map((album) => { const media = album.images.find((item) => item.kind !== 'video') ?? album.images[0]; const src = album.cover || (media?.kind === 'video' ? galleryVideoPoster(media) : media?.src); return <Link href={`/gallery/${encodeURIComponent(album.slug)}`} key={album.slug}>{src ? <Image src={src} alt={`${album.title}封面`} width={media?.width ?? 4} height={media?.height ?? 3} unoptimized /> : <span className="home-album-placeholder" aria-label={`${album.title}暂无封面`}>暂无封面</span>}<span><time dateTime={album.date}>{formatGalleryDate(album.date)}</time>{album.title}<b aria-hidden="true">↗</b></span></Link> })}{!recentAlbums.length && <p className="empty-state">暂时还没有公开相册。</p>}</div></Section>}
    <div className="home-extras"><Section id="workout-title" title="运动" href="/workouts">{workoutsOk ? <dl className="home-workout"><div><dt>{nowShanghai.find((part) => part.type === 'month')?.value} 月运动次数</dt><dd><strong className="home-workout-count">{monthActivities.length}</strong> <small>次</small></dd></div><div><dt>最近一次</dt><dd>{activities[0] ? `${shanghaiDate(activities[0].startedAt).replace(/-/g, '.')} · ${workoutType(activities[0].type)} · ${durationLabel(activities[0].durationSeconds)}` : '暂时没有记录'}</dd></div></dl> : <Unavailable label="运动" />}</Section><Section id="shelf-title" title="书影音" href="/shelf">{shelfOk ? <div className="home-shelf">{shelfItems.map((item) => <Link href="/shelf" key={item.id}><Image src={item.cover} alt={`${item.title}封面`} width={120} height={180} unoptimized /><span>{item.title}<small>{shelfKindLabel(item.kind)}</small></span></Link>)}{!shelfItems.length && <p className="empty-state">暂时还没有书影音收藏。</p>}</div> : <Unavailable label="书影音" />}</Section></div>
  </>
}

export default async function HomePage(options: HomePageOptions = {}) {
  return <div className="home-shell animate-fade-up"><HomeContent {...options} /></div>
}
