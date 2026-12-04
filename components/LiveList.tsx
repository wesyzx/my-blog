'use client'

import { useEffect, useState, type ReactNode } from 'react'
import type { LiveListPage } from '@/lib/live-list'

export default function LiveList<T>({ endpoint, label, empty, children }: {
  endpoint: string
  label: string
  empty: string
  children: (items: T[]) => ReactNode
}) {
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<LiveListPage<T> | null | undefined>()

  useEffect(() => {
    let pending: AbortController | undefined
    async function load() {
      pending?.abort()
      const controller = new AbortController()
      pending = controller
      try {
        const response = await fetch(`${endpoint}?page=${page}`, {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        })
        if (!response.ok) throw new Error('List unavailable')
        const data: LiveListPage<T> = await response.json()
        if (!controller.signal.aborted) setResult(data)
      } catch {
        if (!controller.signal.aborted) setResult(null)
      }
    }

    function refreshVisible() {
      if (document.visibilityState === 'visible') void load()
    }
    function refreshRestored(event: PageTransitionEvent) {
      if (event.persisted) void load()
    }

    void load()
    document.addEventListener('visibilitychange', refreshVisible)
    window.addEventListener('pageshow', refreshRestored)
    return () => {
      pending?.abort()
      document.removeEventListener('visibilitychange', refreshVisible)
      window.removeEventListener('pageshow', refreshRestored)
    }
  }, [endpoint, page])

  function navigate(next: number) {
    setResult(undefined)
    setPage(next)
    window.scrollTo({ top: 0 })
  }

  if (result === undefined) return <div className="empty-state" role="status">正在加载{label}…</div>
  if (result === null) return <div className="empty-state" role="status">暂时无法加载{label}。</div>

  return (
    <>
      {result.items.length ? children(result.items) : <div className="empty-state">{empty}</div>}
      {result.totalPages > 1 && (
        <nav className="pagination live-list-pagination" aria-label={`${label}分页`}>
          <button type="button" disabled={result.page <= 1} onClick={() => navigate(result.page - 1)}>上一页</button>
          <span>第 {result.page} / {result.totalPages} 页</span>
          <button type="button" disabled={result.page >= result.totalPages} onClick={() => navigate(result.page + 1)}>下一页</button>
        </nav>
      )}
    </>
  )
}
