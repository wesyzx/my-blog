import { notFound } from 'next/navigation'
import HomePage from '@/components/HomePage'

// Both EdgeOne projects can opt into this isolated anonymous homepage.
// Use the real homepage canonical and allow indexing after an internal rewrite.
export const dynamic = 'force-static'
export const revalidate = 60
export { homeMetadata as metadata } from '@/lib/metadata'

export default function PublicHome() {
  const enabled = process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1' ||
    process.env.EDGEONE_MAINLAND_PAGE_CACHE === '1'
  if (!enabled || process.env.BLOG_WORKERS_BUILD === '1') notFound()
  return <HomePage fresh />
}
