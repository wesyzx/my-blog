import { sayImageType } from './say-contract.mjs'

/**
 * 书影音（shelf）运行时快照契约。
 *
 * 和说说、博文一样，书架不再由构建期读取仓库里的 JSON：同步脚本把封面按内容哈希
 * 上传到 Worker 的 R2，再条件写入一份快照，站点在请求时读取。仓库内的
 * content/shelf.json 只作为本地开发和 Worker 不可用时的兜底。
 *
 * @typedef {'book' | 'movie' | 'tv' | 'music'} ShelfKind
 * @typedef {{bg: string, fg: string, band: string, bandFg: string, paper: string, paperFg: string, isDark: boolean}} ShelfColors
 * @typedef {{id: string, kind: ShelfKind, source: 'douban' | 'neodb', title: string, creator: string, year: string, seasonNumber?: number, cover: string, aspect: number, colors: ShelfColors, doubanRating: number | null, ratingCount: number, summary: string, url: string, pages: number | null, minutes: number | null, myRating: number | null, comment: string, status: 'done' | 'doing' | 'mark', date: string}} ShelfItem
 * @typedef {{version: 1, complete: true, revision: string, syncedAt: string, source: 'douban' | 'neodb', items: ShelfItem[]}} ShelfSnapshot
 */

export const SHELF_SNAPSHOT_PATH = '/v1/snapshot'
export const SHELF_MEDIA_PATH = '/v1/media/'
export const SHELF_DIGEST = /^[a-f0-9]{64}$/
export const MAX_SHELF_COVER_BYTES = 2 * 1024 * 1024
export const MAX_SHELF_SNAPSHOT_BYTES = 1024 * 1024

const SHELF_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const SHELF_COLOR = /^#[0-9a-f]{6}$/i
const SHELF_KINDS = new Set(['book', 'movie', 'tv', 'music'])
const SHELF_STATUSES = new Set(['done', 'doing', 'mark'])
const SHELF_SOURCES = new Set(['douban', 'neodb'])

/** @param {string} origin @param {string} digest */
export function shelfCoverUrl(origin, digest) {
  return `${origin.replace(/\/$/, '')}${SHELF_MEDIA_PATH}${digest}`
}

/**
 * 封面只接受图片。相册允许动画和 AVIF，书架封面是同步脚本转好尺寸的静态图，
 * 限制成 JPEG / PNG / WebP 三种就够了。
 * @param {Uint8Array} bytes
 */
export function shelfCoverType(bytes) {
  const type = sayImageType(bytes)
  return type === 'image/jpeg' || type === 'image/png' || type === 'image/webp' ? type : null
}

/** @param {string} value */
function shelfDateIsValid(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** @param {unknown} value */
function isHttpsUrl(value) {
  if (typeof value !== 'string' || !value) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

/** @param {unknown} value */
function optionalCount(value) {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0)
}

/** @param {unknown} value */
function optionalRating(value) {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10)
}

/**
 * 把一条书架条目收敛成固定字段顺序。站点、发布脚本和 Worker 都走这个函数，
 * 快照修订号才可能在两端算出同一个值。
 * @param {unknown} input
 * @returns {ShelfItem | null}
 */
export function normalizeShelfItem(input) {
  const item = /** @type {Record<string, any> | null} */ (input)
  if (!item || typeof item !== 'object') return null
  const { id, kind, source, title, creator, year, seasonNumber, cover, aspect, colors } = item
  if (typeof id !== 'string' || !SHELF_ID.test(id)) return null
  if (typeof kind !== 'string' || !SHELF_KINDS.has(kind)) return null
  if (source !== undefined && (typeof source !== 'string' || !SHELF_SOURCES.has(source))) return null
  if (typeof title !== 'string' || !title.trim() || title.length > 200) return null
  if (typeof creator !== 'string' || creator.length > 200) return null
  if (typeof year !== 'string' || year.length > 20) return null
  if (seasonNumber !== undefined && (typeof seasonNumber !== 'number' || !Number.isInteger(seasonNumber) || seasonNumber < 0)) return null
  if (typeof cover !== 'string' || !SHELF_DIGEST.test(cover)) return null
  if (typeof aspect !== 'number' || !Number.isFinite(aspect) || aspect <= 0 || aspect > 10) return null
  if (!colors || typeof colors !== 'object') return null
  for (const key of ['bg', 'fg', 'band', 'bandFg', 'paper', 'paperFg']) {
    if (typeof colors[key] !== 'string' || !SHELF_COLOR.test(colors[key])) return null
  }
  if (typeof colors.isDark !== 'boolean') return null
  if (!optionalRating(item.doubanRating)) return null
  if (typeof item.ratingCount !== 'number' || !Number.isInteger(item.ratingCount) || item.ratingCount < 0) return null
  if (typeof item.summary !== 'string' || item.summary.length > 8000) return null
  if (!isHttpsUrl(item.url)) return null
  if (!optionalCount(item.pages) || !optionalCount(item.minutes)) return null
  if (!optionalRating(item.myRating)) return null
  if (typeof item.comment !== 'string' || item.comment.length > 2000) return null
  if (typeof item.status !== 'string' || !SHELF_STATUSES.has(item.status)) return null
  if (typeof item.date !== 'string' || !shelfDateIsValid(item.date)) return null

  /** @type {ShelfItem} */
  const normalized = {
    id,
    kind: /** @type {ShelfKind} */ (kind),
    source: /** @type {'douban' | 'neodb'} */ (source ?? 'neodb'),
    title,
    creator,
    year,
    ...(seasonNumber === undefined ? {} : { seasonNumber }),
    cover,
    aspect,
    colors: {
      bg: colors.bg, fg: colors.fg, band: colors.band, bandFg: colors.bandFg,
      paper: colors.paper, paperFg: colors.paperFg, isDark: colors.isDark,
    },
    doubanRating: item.doubanRating ?? null,
    ratingCount: item.ratingCount,
    summary: item.summary,
    url: item.url,
    pages: item.pages ?? null,
    minutes: item.minutes ?? null,
    myRating: item.myRating ?? null,
    comment: item.comment,
    status: /** @type {'done' | 'doing' | 'mark'} */ (item.status),
    date: item.date,
  }
  return normalized
}

/** @param {unknown} value @returns {ShelfSnapshot | null} */
export function parseShelfSnapshot(value) {
  const input = /** @type {Partial<ShelfSnapshot> | null} */ (value)
  if (!input || input.version !== 1 || input.complete !== true ||
      typeof input.revision !== 'string' || !SHELF_DIGEST.test(input.revision) ||
      typeof input.syncedAt !== 'string' || typeof input.source !== 'string' ||
      !SHELF_SOURCES.has(input.source) || !Array.isArray(input.items)) return null

  const ids = new Set()
  const items = []
  for (const entry of input.items) {
    const item = normalizeShelfItem(entry)
    if (!item || ids.has(item.id)) return null
    ids.add(item.id)
    items.push(item)
  }
  return {
    version: 1, complete: true, revision: input.revision,
    syncedAt: input.syncedAt, source: input.source, items,
  }
}

/** @param {ShelfSnapshot} snapshot */
export function shelfMediaIds(snapshot) {
  return new Set(snapshot.items.map((item) => item.cover))
}
