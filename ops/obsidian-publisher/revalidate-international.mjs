const REVALIDATE_URL = 'https://blog.guanyan.me/api/revalidate'
const TIMEOUT_MS = 5_000

export async function notifyInternational(resources, {
  env = process.env,
  transport = fetch,
  logger = console,
} = {}) {
  const secret = env.EDGE_KV_REFRESH_SECRET?.trim()
  if (!secret) {
    logger.warn('International revalidation skipped: runtime secret is not configured')
    return { attempted: false, ok: false, reason: 'secret_missing' }
  }

  try {
    const response = await transport(REVALIDATE_URL, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${secret}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ resources }),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok || !payload?.ok) {
      logger.error(`International revalidation failed: HTTP ${response.status}`)
      return { attempted: true, ok: false, reason: 'http_error', status: response.status }
    }
    logger.info(`International revalidation completed: ${resources.join(', ')}`)
    return { attempted: true, ok: true, mode: payload.mode }
  } catch (error) {
    logger.error(`International revalidation failed: ${error instanceof Error ? error.message : 'request error'}`)
    return { attempted: true, ok: false, reason: 'request_error' }
  }
}
