import 'server-only'
import { getEdgeKVProxyUrl } from './edgeone-kv'

export const CONTENT_RESOURCES = ['posts', 'say', 'media', 'workouts', 'workoutRoutes'] as const
export type ContentResource = (typeof CONTENT_RESOURCES)[number]

const REFRESH_SECRET_ENV = 'EDGE_KV_REFRESH_SECRET'
const REFRESH_TIMEOUT_MS = 4_500
const PUBLICATION_ENDPOINTS: Record<ContentResource, string> = {
  posts: 'https://posts.215320.xyz/v1/snapshot',
  say: 'https://say.215320.xyz/v1/snapshot',
  media: 'https://media.215320.xyz/v1/snapshot',
  workouts: 'https://workouts.215320.xyz/v1/workouts.json',
  workoutRoutes: 'https://workouts.215320.xyz/v1/routes.json',
}

export function getContentRefreshSecret() {
  const secret = process.env[REFRESH_SECRET_ENV]?.trim()
  return secret || null
}

function proxyUrl(resource: ContentResource) {
  return getEdgeKVProxyUrl(resource)
}

function timeoutSignal(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(REFRESH_TIMEOUT_MS)
  return signal ? AbortSignal.any([timeout, signal]) : timeout
}

async function refreshKV(resource: ContentResource, secret: string, signal?: AbortSignal) {
  const url = proxyUrl(resource)
  if (!url) throw new Error(`proxy_not_configured:${resource}`)
  const response = await fetch(url, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: { authorization: `Bearer ${secret}`, accept: 'application/json' },
    signal: timeoutSignal(signal),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`refresh_failed:${resource}:${response.status}`)
  }
  const result = await response.json().catch(() => null)
  if (!result || result.ok !== true) throw new Error(`refresh_failed:${resource}`)
  return result
}

async function probePublication(resource: ContentResource, signal?: AbortSignal) {
  const response = await fetch(PUBLICATION_ENDPOINTS[resource], {
    cache: 'no-store',
    redirect: 'error',
    headers: { accept: 'application/json' },
    signal: timeoutSignal(signal),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`publication_unavailable:${resource}:${response.status}`)
  }
  const payload = await response.json()
  if (!payload || typeof payload !== 'object') throw new Error(`publication_invalid:${resource}`)
  return { ok: true, resource }
}

/**
 * Refresh every snapshot before invalidating the international ISR page.
 * A missing proxy is a deliberate, bounded fallback: SSR already reads the
 * fixed publication endpoints directly, so probing them prevents invalidating
 * a page while the real publishers are unavailable.
 */
export async function refreshContentSnapshots(resources: readonly ContentResource[] = CONTENT_RESOURCES, signal?: AbortSignal) {
  const secret = getContentRefreshSecret()
  if (!secret) return { ok: false as const, reason: 'disabled' as const, refreshed: [] as ContentResource[] }

  const hasProxy = resources.every((resource) => proxyUrl(resource))
  if (hasProxy) {
    const results = await Promise.allSettled(resources.map((resource) => refreshKV(resource, secret, signal)))
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) return { ok: false as const, reason: 'refresh_failed' as const, refreshed: [] as ContentResource[] }
    return { ok: true as const, mode: 'kv' as const, refreshed: [...resources] }
  }

  const results = await Promise.allSettled(resources.map((resource) => probePublication(resource, signal)))
  if (results.some((result) => result.status === 'rejected')) {
    return { ok: false as const, reason: 'publication_unavailable' as const, refreshed: [] as ContentResource[] }
  }
  return { ok: true as const, mode: 'direct' as const, refreshed: [...resources] }
}
