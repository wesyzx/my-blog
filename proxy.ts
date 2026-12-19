import { NextResponse, type NextRequest } from 'next/server'

// Next can strip Flight headers before invoking proxy. Exclude them in the
// matcher as well as in the handler. Matcher values must be static literals.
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
      { type: 'header' as const, key: 'next-url' },
      { type: 'header' as const, key: 'purpose' },
      { type: 'header' as const, key: 'sec-purpose' },
      { type: 'header' as const, key: 'next-action' },
      { type: 'header' as const, key: 'range' },
      { type: 'query' as const, key: '_rsc' },
    ],
  }],
}

const bypassHeaders = config.matcher[0].missing.filter(rule => rule.type === 'header')

function acceptsHtml(accept: string | null) {
  return accept?.toLowerCase().split(',').some(item => {
    const [type, ...params] = item.split(';').map(part => part.trim())
    return type === 'text/html' && !params.some(param => /^q\s*=\s*0(?:\.0*)?$/.test(param))
  })
}

export function proxy(request: NextRequest) {
  const { headers, nextUrl } = request
  const host = headers.get('host')
  const mainland = host === 'guanyan.me' && process.env.EDGEONE_MAINLAND_PAGE_CACHE === '1'
  const international = host === 'blog.guanyan.me' && process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1'
  if ((!mainland && !international) || process.env.BLOG_WORKERS_BUILD === '1' ||
    request.method !== 'GET' || nextUrl.pathname !== '/' || nextUrl.search ||
    !acceptsHtml(headers.get('accept')) || bypassHeaders.some(rule => headers.has(rule.key)) ||
    /\bno-(?:store|cache)\b/i.test(headers.get('cache-control') || '')) {
    return NextResponse.next()
  }

  const target = nextUrl.clone()
  target.pathname = '/home-public'
  const response = NextResponse.rewrite(target)
  response.headers.set('EO-CDN-Cache-Control', mainland
    ? 'public, s-maxage=60, stale-while-revalidate=300, durable'
    : 'public, s-maxage=15, must-revalidate, durable')
  // Identifies the selected route. Only the CDN can report a cache hit.
  response.headers.set('X-Blog-Route', 'home-isr')
  return response
}
