'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'

const PAGEVIEWS_URL = 'https://stats.guanyan.me/blog-pageviews.json'

function readTotal(value: unknown): number | null {
  if (!value || typeof value !== 'object' || !('pageviews' in value)) return null
  const { pageviews } = value
  if (typeof pageviews !== 'number' || !Number.isSafeInteger(pageviews) || pageviews < 0) return null

  return pageviews
}

export default function VisitorStats() {
  const pathname = usePathname()
  const [sitePv, setSitePv] = useState<number | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch(PAGEVIEWS_URL, {
      credentials: 'omit',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return
        const total = readTotal(await response.json())
        if (total !== null && !controller.signal.aborted) setSitePv(total)
      })
      .catch(() => {
        // Keep the last valid total or the initial placeholder when the snapshot is unavailable.
      })

    return () => controller.abort()
  }, [pathname])

  return <span>总浏览 <strong>{sitePv === null ? '—' : sitePv.toLocaleString()}</strong> 次</span>
}
