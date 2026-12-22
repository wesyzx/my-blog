import { fetchUpstream } from '@/lib/fetch-upstream'

const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export async function publicationMedia(request: Request, hash: string, {
  origin, path, digest, limit, types, downloads = false,
}: {
  origin: string | null
  path: string
  digest: RegExp
  limit: number
  types: Set<string>
  downloads?: boolean
}) {
  if (hash.length !== 64 || !digest.test(hash)) return new Response(null, { status: 404, headers: noStore })
  if (!origin) return new Response(null, { status: 503, headers: noStore })
  return proxyPublicationMedia(new URL(`${path}${hash}`, origin), request.signal, { limit, types, downloads })
}

export async function proxyPublicationMedia(url: URL, signal: AbortSignal, {
  limit, types, downloads = false, accept, timeoutMs = 8_000,
}: { limit: number; types: Set<string>; downloads?: boolean; accept?: string; timeoutMs?: number }) {
  const timeout = AbortSignal.timeout(timeoutMs)
  const requestHeaders = new Headers({ 'Accept-Encoding': 'identity' })
  if (accept) requestHeaders.set('Accept', accept)
  try {
    const upstream = await fetchUpstream(url, {
      cache: 'no-store', redirect: 'error', credentials: 'omit', headers: requestHeaders,
      signal: AbortSignal.any([timeout, signal]),
    })
    const type = upstream.headers.get('content-type')?.toLowerCase()
    const length = upstream.headers.get('content-length')
    const encoding = upstream.headers.get('content-encoding')
    if (upstream.status !== 200 || upstream.redirected || !upstream.body || !type || !types.has(type) ||
        (encoding && encoding !== 'identity') ||
        (length !== null && (!/^\d+$/.test(length) || Number(length) < 1 || Number(length) > limit))) {
      await upstream.body?.cancel().catch(() => {})
      return new Response(null, { status: upstream.status === 404 ? 404 : 502, headers: noStore })
    }

    let bytes = 0
    const expectedSize = length === null ? limit : Number(length)
    const body = upstream.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength
        if (bytes > expectedSize) throw new Error('Publication media exceeds its size limit')
        controller.enqueue(chunk)
      },
    }))
    const headers = new Headers({ ...noStore, 'Content-Type': type })
    if (length !== null) headers.set('Content-Length', length)
    if (downloads && type === 'application/pdf') {
      headers.set('Content-Disposition', 'attachment; filename="attachment.pdf"')
      headers.set('Content-Security-Policy', 'sandbox')
    }
    return new Response(body, { headers })
  } catch {
    return new Response(null, { status: timeout.aborted ? 504 : 502, headers: noStore })
  }
}
