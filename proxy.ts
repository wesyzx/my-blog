import { NextResponse, type NextRequest } from 'next/server'

const BYPASS_HEADERS = [
  'cookie',
  'authorization',
  'rsc',
  'next-router-prefetch',
  'next-router-state-tree',
  'next-router-segment-prefetch',
  'purpose',
  'sec-purpose',
  'next-action',
]

// Keep the matcher scoped to the real homepage. The host and request checks
// below are still required because the same build serves Preview and mainland.
export const config = { matcher: ['/', '/home-public'] }

export function proxy(request: NextRequest) {
  const { headers, nextUrl } = request
  const host = headers.get('host')
  const acceptsHtml = headers.get('accept')?.split(',').some((value) => value.trim().startsWith('text/html'))
  const cacheEnabled = process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1'

  // Never expose the internal destination on mainland, Preview, or direct
  // requests to another host. Rewriting back to / keeps the normal dynamic page.
  if (nextUrl.pathname === '/home-public' && host !== 'www.guanyan.me') {
    const target = nextUrl.clone()
    target.pathname = '/'
    return NextResponse.rewrite(target)
  }
  if (!cacheEnabled || host !== 'www.guanyan.me' || nextUrl.pathname !== '/' || request.method !== 'GET' ||
    nextUrl.search || !acceptsHtml || BYPASS_HEADERS.some((key) => headers.has(key))) {
    return NextResponse.next()
  }

  const target = nextUrl.clone()
  target.pathname = '/home-public'
  return NextResponse.rewrite(target)
}
