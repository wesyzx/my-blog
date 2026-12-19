import { headers } from 'next/headers'
import HomePage from '@/components/HomePage'

export const dynamic = 'force-dynamic'
export { homeMetadata as metadata } from '@/lib/metadata'

export default async function Home({ searchParams }: { searchParams: Promise<{ home_retry?: string | string[] }> }) {
  if ((await headers()).get('host') !== 'guanyan.me') return <HomePage />

  const { home_retry } = await searchParams
  return <HomePage apexCache fresh={home_retry === '1'} />
}
