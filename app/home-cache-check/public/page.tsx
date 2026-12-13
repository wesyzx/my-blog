import { notFound } from 'next/navigation'

export const dynamic = 'force-static'
export const revalidate = 60
export const metadata = { robots: { index: false, follow: false } }

export default function PublicProbe() {
  if (process.env.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1') notFound()
  return <p data-probe="public" data-generation={new Date().toISOString()}>ISR</p>
}
