export function fetchUpstream(url: URL, init: RequestInit, source?: 'posts' | 'say' | 'gallery' | 'workouts' | 'shelf') {
  if (!source || process.env.BLOG_UPSTREAM_TIMING !== '1') return fetch(url, init)

  const start = performance.now()
  const log = (status: number | 'aborted' | 'error') => {
    console.info(JSON.stringify({ event: 'blog_upstream_headers', source, status, durationMs: Math.round(performance.now() - start) }))
  }
  return fetch(url, init).then((response) => {
    log(response.status)
    return response
  }, (error: unknown) => {
    log(init.signal?.aborted ? 'aborted' : 'error')
    throw error
  })
}

export function galleryManifestUrls() {
  const override = process.env.GALLERY_LIVE_MANIFEST_URL
  return override ? [override] : [
    'https://img.guanyan.me/webp/gallery-manifest',
    'https://img.215320.xyz/webp/gallery-manifest',
  ]
}
