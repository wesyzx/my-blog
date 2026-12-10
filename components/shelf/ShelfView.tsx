'use client'

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ShelfItem, ShelfKind, ShelfStatus } from '@/lib/shelf'
import PageHeader from '../PageHeader'
import ShelfDetail from './ShelfDetail'
import ShelfMedia from './ShelfMedia'
import styles from './Shelf.module.css'

type Filter = ShelfKind
type StatusFilter = ShelfStatus | 'all'

const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'done', label: '看完' },
  { value: 'doing', label: '在看' },
  { value: 'mark', label: '想看' },
]

interface ShelfViewProps {
  items: ShelfItem[]
}

const KINDS: Array<{ value: ShelfKind; label: string; unit: string }> = [
  { value: 'book', label: '书籍', unit: '本' },
  { value: 'movie', label: '电影', unit: '部' },
  { value: 'tv', label: '剧集', unit: '部' },
  { value: 'music', label: '音乐', unit: '张' },
]

export default function ShelfView({ items }: ShelfViewProps) {
  const [filter, setFilter] = useState<Filter>('book')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [activeItem, setActiveItem] = useState<ShelfItem | null>(null)
  const headingRef = useRef<HTMLDivElement>(null)
  const displayRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const heading = headingRef.current
    const display = displayRef.current
    if (!heading || !display) return

    const measure = () => {
      // Measure in document coordinates without the page's entrance transform.
      let top = 0
      for (let element: HTMLElement | null = display; element; element = element.offsetParent as HTMLElement | null) {
        top += element.offsetTop
      }
      display.style.setProperty('--display-top', `${top}px`)
    }

    measure()
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(heading)
    const frame = display.closest('.site-frame')
    if (frame) observer?.observe(frame)

    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [])

  const filtered = useMemo(() => items.filter((item) => (
    item.kind === filter && (statusFilter === 'all' || item.status === statusFilter)
  )), [filter, items, statusFilter])

  const active = KINDS.find((kind) => kind.value === filter) ?? KINDS[0]
  const summary = `${filtered.length} ${active.unit}`

  const closeDetail = useCallback(() => setActiveItem(null), [])

  return (
    <div className="page-shell animate-fade-up">
      <div ref={headingRef} className={styles.heading}>
        <PageHeader
          title="书影音"
          className="shelf-page-header"
          actions={(
            <nav className="category-filter" aria-label="筛选书影音">
              <div className="category-links">
                {KINDS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={filter === option.value ? 'active' : ''}
                    onClick={() => setFilter(option.value)}
                    aria-pressed={filter === option.value}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </nav>
          )}
        />
        <nav className={styles.statusFilter} aria-label="按状态筛选">
          {STATUS_FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={statusFilter === option.value ? styles.statusFilterActive : ''}
              onClick={() => setStatusFilter(option.value)}
              aria-pressed={statusFilter === option.value}
            >
              {option.label}
            </button>
          ))}
        </nav>
        <p className={styles.meta}>{summary}</p>
      </div>

      <div ref={displayRef} className={styles.display}>
        <ShelfMedia key={filter} kind={filter} label={active.label} items={filtered} onOpen={setActiveItem} />
      </div>

      <ShelfDetail item={activeItem} onClose={closeDetail} />
    </div>
  )
}
