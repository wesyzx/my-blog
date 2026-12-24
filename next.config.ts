import type { NextConfig } from 'next'

const edgeOne = process.env.BLOG_WORKERS_BUILD !== '1'
const mainland = edgeOne && process.env.EDGEONE_MAINLAND_PAGE_CACHE === '1'
const international = edgeOne && process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1'

const nextConfig: NextConfig = {
  // The prerender and proxy must agree on the same build-time switches.
  env: {
    EDGEONE_MAINLAND_PAGE_CACHE: mainland ? '1' : '0',
    EDGEONE_INTERNATIONAL_HOME_CACHE: international ? '1' : '0',
  },
  // Bound the default year-long CDN stale window on the 60s ISR route.
  ...(mainland || international ? { expireTime: mainland ? 120 : 60 } : {}),
  async headers() {
    const iconHeaders = mainland ? ['/favicon.ico', '/icon.png', '/apple-icon.png'].map(source => ({
      source,
      has: [{ type: 'host' as const, value: 'guanyan\\.me' }],
      headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }],
    })) : []
    return [...iconHeaders, {
      source: '/publish-status.json',
      headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }],
    }, {
      source: '/(.*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }]
  },
  images: {
    // Match the Worker ladder: a 3840w descriptor must not point at 2400px
    // bytes, which makes browsers choose undersized previews on dense screens.
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 2400],
    imageSizes: [32, 48, 64, 96, 128, 256, 384],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: '**.guanyan.me',
      },
      {
        protocol: 'https',
        hostname: 'img.215320.xyz',
      },
      {
        protocol: 'https',
        hostname: 'media.215320.xyz',
      },
    ],
  },
  output: process.env.BLOG_WORKERS_BUILD === '1' ? undefined : 'standalone',
}

export default nextConfig
