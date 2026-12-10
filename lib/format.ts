/**
 * 展示用的日期格式化。
 *
 * ueno 的列表和文章页都用英文短月格式（Nov 13, 2025），
 * 这里集中一处，避免三个文件各写一遍。
 */

/** ueno 风格：Nov 13, 2025 */
export function formatItemDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value || '—'
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

const galleryDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'long', timeZone: 'UTC',
})

export function formatGalleryDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value || '—' : galleryDateFormatter.format(date)
}

const homeDateFormatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeZone: 'UTC' })

export function itemDateKey(value: string): string {
  // Use the recorded calendar date, including when the value has a time and offset.
  const isoDate = value.match(/^(\d{4}-\d{2}-\d{2})/)
  if (isoDate) return isoDate[1]

  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}

export function formatHomeDate(value: string): string {
  const date = new Date(itemDateKey(value))
  return Number.isNaN(date.getTime()) ? value || '—' : homeDateFormatter.format(date)
}
