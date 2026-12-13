import { NextResponse, type NextRequest } from 'next/server'

// Next strips Flight headers before invoking proxy(), so match them first.
export const config = { matcher: [{
  source: '/home-cache-check',
  missing: [
    { type: 'header', key: 'rsc' },
    { type: 'header', key: 'next-router-prefetch' },
    { type: 'header', key: 'next-router-state-tree' },
    { type: 'header', key: 'next-router-segment-prefetch' },
    { type: 'query', key: '_rsc' },
  ],
}] }

export function proxy(request: NextRequest) {
  const { headers, nextUrl } = request
  if (headers.get('host') !== 'www.guanyan.me') return NextResponse.next()
  if (request.method !== 'GET' || nextUrl.search || !headers.get('accept')?.startsWith('text/html') ||
    ['cookie', 'authorization', 'rsc', 'next-router-prefetch', 'next-router-state-tree',
      'next-router-segment-prefetch', 'purpose', 'sec-purpose', 'next-action'].some(key => headers.has(key))) {
    return NextResponse.next()
  }
  const target = nextUrl.clone()
  target.pathname = '/home-cache-check/public'
  return NextResponse.rewrite(target)
}
