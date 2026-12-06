import { getStore, listStores } from '@edgeone/pages-blob'

// 临时诊断：看看 Blob SDK 在这个运行时里卡在哪一步。
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function timed<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function attempt(name: string, run: () => Promise<unknown>, ms = 8000) {
  const started = Date.now()
  try {
    const value = await timed(run(), ms)
    return { name, ok: true, ms: Date.now() - started, value }
  } catch (error) {
    const detail = error as { name?: string; message?: string }
    return { name, ok: false, ms: Date.now() - started, error: `${detail.name ?? 'Error'}: ${detail.message ?? String(error)}` }
  }
}

export async function GET() {
  const store = () => getStore({ name: 'blog-thumbs' })
  const result = {
    runtime: {
      node: process.version,
      env: process.env.PAGES_BLOB_STS_ENV ?? null,
    },
    env: {
      deployCredential: !!process.env.PAGES_BLOB_DEPLOY_CREDENTIAL,
      projectId: process.env.PAGES_PROJECT_ID ? 'set' : null,
      thumbsToken: !!process.env.THUMBS_TOKEN,
    },
    checks: [
      await attempt('sts-reachable', () => fetch('https://blob-sts.edgeone.site/', { method: 'POST' }), 8000),
      await attempt('listStores', () => listStores({}), 8000),
      await attempt('set', () => store().set('probe/marker', 'ok', { cacheControl: 'no-store' }), 10000),
      await attempt('get-text', () => store().get('probe/marker', { type: 'text' }), 8000),
      await attempt('get-missing', () => store().get('probe/nothing', { type: 'text' }), 8000),
      await attempt('get-blob', () => store().get('probe/marker', { type: 'blob' }), 8000),
    ],
  }
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
