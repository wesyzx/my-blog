import { fileURLToPath } from 'node:url'
import { cloudflare } from '@cloudflare/vite-plugin'
import { imagesOptimizer } from '@vinext/cloudflare/images/images-optimizer'
import { defineConfig, loadEnv } from 'vite'
import vinext from 'vinext'

export default defineConfig(({ mode }) => {
  const publicEnv = loadEnv(mode, fileURLToPath(new URL('../../', import.meta.url)), 'NEXT_PUBLIC_')
  return {
    define: Object.fromEntries(Object.entries(publicEnv).map(([key, value]) => [`process.env.${key}`, JSON.stringify(value)])),
    resolve: {
      alias: { '@/lib/fetch-upstream': fileURLToPath(new URL('./vinext-upstream.mjs', import.meta.url)) },
    },
    plugins: [
      vinext({ images: { optimizer: imagesOptimizer() } }),
      cloudflare({ viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] } }),
    ],
  }
})
