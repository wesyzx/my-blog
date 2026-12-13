import { notFound } from 'next/navigation'
import HomePage from '@/components/HomePage'

// This route is intentionally isolated from the dynamic root route. The proxy
// only selects it for anonymous international HTML requests.
export const dynamic = 'force-static'
export const revalidate = 60
export const metadata = {
  title: '轨道之外',
  robots: { index: false, follow: false },
}

export default function PublicHome() {
  if (process.env.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1' || process.env.BLOG_WORKERS_BUILD === '1') {
    notFound()
  }
  return <HomePage fresh />
}
