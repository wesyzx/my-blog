'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

// A refresh can switch from the rewritten static route to the dynamic root,
// remounting this component. Keep the cooldown across that transition.
let nextAttempt = 0

export default function HomeRecovery() {
  const router = useRouter()
  useEffect(() => {
    const recover = () => {
      const now = performance.now()
      if (now < nextAttempt || !navigator.onLine) return
      nextAttempt = now + 60_000
      router.refresh()
    }
    const timer = window.setTimeout(recover, 500)
    window.addEventListener('online', recover)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('online', recover)
    }
  }, [router])
  return null
}
