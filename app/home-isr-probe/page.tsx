import { notFound } from 'next/navigation'
import Home from '../page'

// Isolate the experiment from /, including its custom CDN response headers.
export const dynamic = 'force-static'
export const revalidate = 60
export const metadata = { robots: { index: false, follow: false } }

export default function HomeIsrProbe() {
  if (process.env.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1' || process.env.BLOG_WORKERS_BUILD === '1') notFound()
  return <div data-isr-generated={new Date().toISOString()}><Home /></div>
}
