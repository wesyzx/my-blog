import { env } from 'cloudflare:workers'

const bindings = new Map([
  ['https://posts.215320.xyz', env.BLOG_POSTS],
  ['https://say.215320.xyz', env.BLOG_SAY],
  ['https://workouts.215320.xyz', env.BLOG_WORKOUTS],
  ['https://media.215320.xyz', env.BLOG_MEDIA],
])

const galleryManifestUrl = 'https://img.215320.xyz/webp/gallery-manifest'

export function galleryManifestUrls() {
  return [galleryManifestUrl]
}

export async function fetchUpstream(url, { cache, credentials, redirect, ...init }) {
  const galleryManifest = url.href === galleryManifestUrl
  const service = galleryManifest ? env.BLOG_IMAGES : bindings.get(url.origin)
  if (galleryManifest && !service) throw new Error('Missing BLOG_IMAGES service binding')
  if (!service) return fetch(url, { cache, credentials, redirect, ...init })

  const response = await service.fetch(new Request(url, { ...init, redirect: 'manual' }))
  if (redirect === 'error' && response.status >= 300 && response.status < 400) {
    await response.body?.cancel()
    throw new Error('Unexpected data Worker redirect')
  }
  return response
}
