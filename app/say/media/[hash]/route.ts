import { getSayOrigin } from '@/lib/say'
import { MAX_SAY_IMAGE_BYTES, SAY_DIGEST, SAY_MEDIA_PATH } from '@/lib/say-contract.mjs'

const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export async function GET(request: Request, { params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params
  if (hash.length !== 64 || !SAY_DIGEST.test(hash)) return new Response(null, { status: 404, headers: noStore })
  const origin = getSayOrigin()
  if (!origin) return new Response(null, { status: 503, headers: noStore })

  const timeout = AbortSignal.timeout(8_000)
  try {
    const upstream = await fetch(new URL(`${SAY_MEDIA_PATH}${hash}`, origin), {
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      headers: { 'Accept-Encoding': 'identity' },
      signal: AbortSignal.any([timeout, request.signal]),
    })
    const type = upstream.headers.get('content-type')?.toLowerCase()
    const length = upstream.headers.get('content-length')
    const encoding = upstream.headers.get('content-encoding')
    if (upstream.status !== 200 || upstream.redirected || !upstream.body || !type || !imageTypes.has(type) ||
        (encoding && encoding !== 'identity') ||
        (length !== null && (!/^\d+$/.test(length) || Number(length) < 1 || Number(length) > MAX_SAY_IMAGE_BYTES))) {
      await upstream.body?.cancel().catch(() => {})
      return new Response(null, { status: upstream.status === 404 ? 404 : 502, headers: noStore })
    }

    let bytes = 0
    const limit = length === null ? MAX_SAY_IMAGE_BYTES : Number(length)
    const body = upstream.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength
        if (bytes > limit) throw new Error('Say media exceeds its size limit')
        controller.enqueue(chunk)
      },
    }))
    return new Response(body, {
      headers: { ...noStore, 'Content-Type': type, ...(length === null ? {} : { 'Content-Length': length }) },
    })
  } catch {
    return new Response(null, { status: timeout.aborted ? 504 : 502, headers: noStore })
  }
}
