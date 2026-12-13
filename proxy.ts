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
export const config = {
  matcher: [{
    source: '/',
    missing: [
      { type: 'header' as const, key: 'cookie' },
      { type: 'header' as const, key: 'authorization' },
      { type: 'header' as const, key: 'rsc' },
      { type: 'header' as const, key: 'next-router-prefetch' },
      { type: 'header' as const, key: 'next-router-state-tree' },
      { type: 'header' as const, key: 'next-router-segment-prefetch' },
      { type: 'header' as const, key: 'purpose' },
      { type: 'header' as const, key: 'sec-purpose' },
      { type: 'header' as const, key: 'next-action' },
      { type: 'query' as const, key: '_rsc' },
    ],
  }],
}

export function proxy(request: NextRequest) {
  const { headers, nextUrl } = request
  const acceptsHtml = headers.get('accept')?.split(',').some((value) => value.trim().startsWith('text/html'))
  const cacheEnabled = process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1' && process.env.BLOG_WORKERS_BUILD !== '1'

  if (!cacheEnabled || headers.get('host') !== 'blog.guanyan.me' || request.method !== 'GET' ||
    nextUrl.search || !acceptsHtml || BYPASS_HEADERS.some((key) => headers.has(key))) {
    return NextResponse.next()
  }

  const target = nextUrl.clone()
  target.pathname = '/home-public'
  return NextResponse.rewrite(target)
}
