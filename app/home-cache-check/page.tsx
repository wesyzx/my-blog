import { notFound } from 'next/navigation'

export const dynamic = 'force-dynamic'
export const metadata = { robots: { index: false, follow: false } }

export default function Bypass() {
  if (process.env.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1') notFound()
  return <p data-probe="dynamic">Bypass</p>
}
