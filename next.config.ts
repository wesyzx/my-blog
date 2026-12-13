import type { NextConfig } from 'next'

const cacheHome = process.env.EDGEONE_INTERNATIONAL_HOME_CACHE === '1' && process.env.BLOG_WORKERS_BUILD !== '1'
const anonymousHtml = {
  has: [{ type: 'header' as const, key: 'accept', value: 'text/html.*' }],
  missing: [
    ...['rsc', 'next-router-prefetch', 'next-router-state-tree', 'next-router-segment-prefetch', 'authorization', 'cookie']
      .map(key => ({ type: 'header' as const, key })),
    { type: 'query' as const, key: '_rsc' },
  ],
}

const nextConfig: NextConfig = {
  async rewrites() {
    return { beforeFiles: cacheHome ? [{
      source: '/home-cache-check', destination: '/home-cache-check/public', ...anonymousHtml,
    }] : [], afterFiles: [], fallback: [] }
  },
  async headers() {
    return [...(cacheHome ? [{
      source: '/',
      ...anonymousHtml,
      // Makers otherwise derives a private edge policy from the dynamic SSR response.
      headers: [
        { key: 'Cache-Control', value: 'public, max-age=10, s-maxage=15, must-revalidate, durable' },
        { key: 'EO-CDN-Cache-Control', value: 'public, s-maxage=15, durable' },
      ],
    }] : []), {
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
