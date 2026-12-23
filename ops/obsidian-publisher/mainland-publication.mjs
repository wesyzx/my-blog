const endpoint = 'https://guanyan.me/api/publication'

export async function publishMainland(resource, snapshot, version, {
  env = process.env, transport = fetch,
} = {}) {
  if (!Number.isSafeInteger(version) || version <= 0) {
    return { ok: false, attempted: false, reason: 'invalid_version' }
  }
  if (!resource || typeof resource !== 'string' || !snapshot || typeof snapshot !== 'object') {
    return { ok: false, attempted: false, reason: 'invalid_publication' }
  }
  const secret = env.MAINLAND_PUBLICATION_SECRET?.trim()
  if (!secret) return { ok: false, attempted: false, reason: 'secret_missing' }
  try {
    const response = await transport(endpoint, {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ resource, version, snapshot }),
    })
    const { status } = response
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return { ok: false, attempted: true, status, reason: status === 409 ? 'stale_version' : 'http_error' }
    }
    const result = await response.json().catch(() => null)
    if (result?.ok !== true || result.version !== version) {
      return { ok: false, attempted: true, status, reason: 'invalid_confirmation' }
    }
    return { ok: true, version }
  } catch {
    return { ok: false, attempted: true, reason: 'request_error' }
  }
}
