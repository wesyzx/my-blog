import { bindings, defineConfig, defineWorker } from 'cf/config'

export default defineConfig({
  worker: defineWorker({
    name: 'blog-vinext',
    domains: ['blog.215320.xyz'],
    workersDev: false,
    previewUrls: false,
    entrypoint: './worker.mjs',
    compatibilityDate: '2026-12-03',
    compatibilityFlags: ['nodejs_compat'],
    assets: { htmlHandling: 'none', notFoundHandling: 'none' },
    env: {
      ASSETS: bindings.assets(),
      IMAGES: bindings.images(),
      BLOG_IMAGES: bindings.worker({ worker: 'blog-image-webp' }),
      BLOG_POSTS: bindings.worker({ worker: 'blog-posts' }),
      BLOG_SAY: bindings.worker({ worker: 'blog-say' }),
      BLOG_WORKOUTS: bindings.worker({ worker: 'workouts' }),
      BLOG_MEDIA: bindings.worker({ worker: 'blog-meida' }),
    },
  }),
})
