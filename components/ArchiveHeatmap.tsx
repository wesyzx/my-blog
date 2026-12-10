 'use client'

import Link from 'next/link'
import { useState } from 'react'
import { itemDateKey } from '@/lib/format'
import type { SiteUpdate } from '@/lib/site-updates'

const DAY_MS = 24 * 60 * 60 * 1000

const KIND_LABELS: Record<SiteUpdate['kind'], string> = {
  post: '博文',
  gallery: '相册',
  food: '美食',
  say: '说说',
}

function formatDate(date: Date) {
  return date.toISOString().slice(0, 10)
}

function levelFor(count: number) {
  if (count === 0) return 0
  if (count === 1) return 1
  if (count === 2) return 2
  if (count === 3) return 3
  return 4
}

export default function ArchiveHeatmap({ updates, variant = 'archive' }: { updates: SiteUpdate[]; variant?: 'archive' | 'home' }) {
  const isHome = variant === 'home'
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const now = new Date()
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const rangeStart = new Date(today.getTime() - 364 * DAY_MS)
  const gridStart = new Date(rangeStart)
  gridStart.setUTCDate(gridStart.getUTCDate() - gridStart.getUTCDay())

  const gridEnd = new Date(today)
  gridEnd.setUTCDate(gridEnd.getUTCDate() + (6 - gridEnd.getUTCDay()))

  const visibleStart = formatDate(rangeStart)
  const visibleEnd = formatDate(today)
  let visibleUpdateCount = 0
  const counts = new Map<string, { count: number; kinds: Set<SiteUpdate['kind']> }>()
  for (const update of updates) {
    const key = itemDateKey(update.date)
    if (!key || key < visibleStart || key > visibleEnd) continue
    const current = counts.get(key) ?? { count: 0, kinds: new Set<SiteUpdate['kind']>() }
    current.count += 1
    current.kinds.add(update.kind)
    counts.set(key, current)
    visibleUpdateCount += 1
  }
  const activeDays = counts.size

  const days: Date[] = []
  for (let cursor = new Date(gridStart); cursor <= gridEnd; cursor = new Date(cursor.getTime() + DAY_MS)) {
    days.push(cursor)
  }

  const weekCount = Math.ceil(days.length / 7)
  const monthLabels = days.reduce<Array<{ label: string; column: number }>>((labels, day, index) => {
    if (day.getUTCDate() !== 1) return labels
    const column = Math.floor(index / 7) + 1
    if (column <= weekCount - 2) {
      labels.push({
        label: new Intl.DateTimeFormat('zh-CN', { month: 'short', timeZone: 'UTC' }).format(day),
        column,
      })
    }
    return labels
  }, [])

  return (
    <section className={`archive-activity${isHome ? ' archive-activity--home' : ''}`} aria-labelledby="archive-activity-title">
      <header className={`archive-activity-heading${isHome ? ' archive-activity-heading--home' : ''}`}>
        {isHome ? (
          <>
            <div className="archive-activity-home-copy">
              <p className="editorial-meta">PAST 365 DAYS</p>
              <div className="archive-activity-home-title">
                <h1 id="archive-activity-title">年度轨迹</h1>
                <span>{activeDays} 个记录日 · {visibleUpdateCount} 次更新</span>
              </div>
            </div>
            <span className="archive-activity-legend" aria-label="颜色越深，当天更新越多">
              少
              {[0, 1, 2, 3, 4].map((level) => <i key={level} className={`archive-activity-day level-${level}`} />)}
              多
            </span>
          </>
        ) : (
          <>
            <div>
              <p className="editorial-meta">PAST 365 DAYS</p>
              <h2 id="archive-activity-title">这一年</h2>
            </div>
            <p>{activeDays} 个记录日 · {visibleUpdateCount} 次更新</p>
          </>
        )}
      </header>

      <div className="archive-activity-scroll">
        <div className="archive-activity-chart" style={{ minWidth: `${weekCount * 12 - 3}px` }}>
          <div className="archive-activity-months" style={{ gridTemplateColumns: `repeat(${weekCount}, 9px)` }} aria-hidden="true">
            {monthLabels.map((month) => (
              <span key={`${month.label}-${month.column}`} style={{ gridColumnStart: month.column }}>
                {month.label}
              </span>
            ))}
          </div>
          <div className="archive-activity-grid" role={isHome ? 'group' : 'img'} aria-label={`过去一年共有 ${activeDays} 个记录日，更新 ${visibleUpdateCount} 次`}>
            {days.map((day) => {
              const key = formatDate(day)
              const activity = counts.get(key)
              const isOutsideRange = day < rangeStart || day > today
              const count = isOutsideRange ? 0 : activity?.count ?? 0
              const kinds = activity ? Array.from(activity.kinds).map((kind) => KIND_LABELS[kind]).join('、') : ''
              const title = count > 0 ? `${key} · ${count} 次更新（${kinds}）` : `${key} · 没有记录`

              return isHome ? <button
                  key={key}
                  type="button"
                  className={isOutsideRange ? 'is-outside' : count > 0 ? `level-${levelFor(count)}` : undefined}
                  title={isOutsideRange ? undefined : title}
                  aria-label={title}
                  aria-pressed={selectedDate === key}
                  disabled={isOutsideRange || count === 0}
                  onClick={() => setSelectedDate(selectedDate === key ? null : key)}
                /> : <span
                  key={key}
                  className={isOutsideRange ? 'is-outside' : count > 0 ? `level-${levelFor(count)}` : undefined}
                  title={isOutsideRange ? undefined : title}
                />
            })}
          </div>
        </div>
      </div>

      {isHome && selectedDate && counts.has(selectedDate) && (
        <div className="archive-activity-selection" aria-live="polite">
          <time dateTime={selectedDate}>{selectedDate}</time>
          <ul>{updates.filter((update) => itemDateKey(update.date) === selectedDate).map((update) => <li key={update.id}><span>{KIND_LABELS[update.kind]}</span><Link href={update.href}>{update.title}</Link></li>)}</ul>
        </div>
      )}

      {!isHome && (
        <footer className="archive-activity-footer">
          <span>过去 365 天</span>
          <span className="archive-activity-legend" aria-label="颜色越深，当天更新越多">
            少
            {[0, 1, 2, 3, 4].map((level) => <i key={level} className={`archive-activity-day level-${level}`} />)}
            多
          </span>
        </footer>
      )}
    </section>
  )
}
