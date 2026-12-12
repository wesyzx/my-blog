/**
 * 把博文封面预热成 EdgeOne Blob 缩略图。
 *
 * 跑在 ECS 的 posts 定时任务里，也可以在本地手动跑。不上原生依赖：
 * 取图走 Cloudflare 的 cdn-cgi/image 现转 WebP，再把字节推给站点的
 * `/thumbs/<width>/<key>` 路由（写接口用 THUMBS_TOKEN 鉴权）。
 *
 *   THUMBS_TOKEN=... node scripts/thumb-upload.mjs [--dry-run] [--widths=640,1200]
 */
import { coverOf } from '../lib/post-cover.mjs'
import { THUMB_WIDTHS, thumbKeyFromCover, thumbSourceUrl } from '../lib/thumbs.mjs'

const SITE = (process.env.THUMBS_URL || 'https://guanyan.me').replace(/\/+$/, '')
const POSTS = (process.env.POSTS_API_URL || 'https://posts.215320.xyz').replace(/\/+$/, '')
const SAY = (process.env.SAY_API_URL || 'https://say.215320.xyz').replace(/\/+$/, '')
const IMAGE_RESIZE = (process.env.THUMB_RESIZE_ORIGIN || 'https://img.215320.xyz').replace(/\/+$/, '')
const TOKEN = process.env.THUMBS_TOKEN || ''
const DRY_RUN = process.argv.includes('--dry-run')
const widthsArg = process.argv.find((arg) => arg.startsWith('--widths='))
const WIDTHS = widthsArg ? widthsArg.slice('--widths='.length).split(',').map(Number) : [...THUMB_WIDTHS]
const QUALITY = Number(process.env.THUMB_QUALITY || 78)
const CONCURRENCY = Number(process.env.THUMB_CONCURRENCY || 4)

if (!WIDTHS.every((width) => THUMB_WIDTHS.includes(width))) {
  console.error(`宽度只支持 ${THUMB_WIDTHS.join(' / ')}`)
  process.exit(2)
}

/** 回源地址统一从 key 推出来：cdn-cgi/image 只吃同 zone（215320.xyz）的源。 */
function resizeUrl(key, width) {
  const source = thumbSourceUrl(key)
  if (!source) return null
  return `${IMAGE_RESIZE}/cdn-cgi/image/width=${width},format=webp,quality=${QUALITY}/${source}`
}

async function uploadOne(src, width) {
  const key = thumbKeyFromCover(src, width)
  if (!key) return { skipped: true }
  const url = resizeUrl(key, width)
  if (!url) return { skipped: true }
  const target = `${SITE}/thumbs/${key}`
  if (DRY_RUN) return { key, target, url, dryRun: true }

  const started = Date.now()
  const resized = await fetch(url, { headers: { Accept: 'image/webp' } })
  if (!resized.ok) throw new Error(`resize ${resized.status} for ${src}`)
  const bytes = await resized.arrayBuffer()
  const put = await fetch(target, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'image/webp' },
    body: bytes,
  })
  if (!put.ok) throw new Error(`upload ${put.status}: ${(await put.text()).slice(0, 200)}`)
  return { key, bytes: bytes.byteLength, ms: Date.now() - started }
}

async function main() {
  if (!DRY_RUN && !TOKEN) {
    console.error('缺少 THUMBS_TOKEN')
    process.exit(2)
  }

  const snapshot = await fetch(`${POSTS}/v1/snapshot`, { headers: { Accept: 'application/json' } })
  if (!snapshot.ok) throw new Error(`snapshot ${snapshot.status}`)
  const { entries = [] } = await snapshot.json()

  const jobs = []
  for (const post of entries) {
    // 和站点一致：没写封面就用正文第一张图。
    const cover = coverOf(post)
    if (!cover) continue
    for (const width of WIDTHS) jobs.push({ src: cover, width, slug: post.slug })
  }

  const saySnapshot = await fetch(`${SAY}/v1/snapshot`, { headers: { Accept: 'application/json' } })
  if (!saySnapshot.ok) throw new Error(`say snapshot ${saySnapshot.status}`)
  const { entries: sayEntries = [] } = await saySnapshot.json()
  for (const entry of sayEntries) {
    for (const part of entry.parts ?? []) {
      if (!part.image) continue
      const src = `/say/media/${part.image}`
      for (const width of WIDTHS) jobs.push({ src, width, slug: `say:${entry.id}` })
    }
  }

  let uploaded = 0
  let skipped = 0
  let bytes = 0
  const failures = []
  for (let index = 0; index < jobs.length; index += CONCURRENCY) {
    const group = jobs.slice(index, index + CONCURRENCY)
    const results = await Promise.allSettled(group.map((job) => uploadOne(job.src, job.width)))
    results.forEach((result, offset) => {
      const job = group[offset]
      if (result.status === 'rejected') {
        failures.push(`${job.slug}(${job.width}): ${result.reason?.message ?? result.reason}`)
        return
      }
      if (result.value.skipped) {
        skipped += 1
        return
      }
      uploaded += 1
      bytes += result.value.bytes ?? 0
    })
  }

  console.log(JSON.stringify({
    posts: entries.length, say: sayEntries.length, jobs: jobs.length, uploaded, skipped, bytes, failures, dryRun: DRY_RUN,
  }, null, 2))
  if (failures.length > 0) process.exitCode = 1
}

await main()
