import { revalidatePath } from 'next/cache'
import { CONTENT_RESOURCES, getContentRefreshSecret, refreshContentSnapshots, type ContentResource } from '@/lib/content-invalidation'

export const dynamic = 'force-dynamic'

const HOME_PATH = '/home-public'

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function authorized(request: Request, secret: string) {
  const value = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  return value === secret
}

function requestedResources(body: unknown): ContentResource[] | null {
  if (!body || typeof body !== 'object' || !Array.isArray((body as { resources?: unknown }).resources)) {
    return [...CONTENT_RESOURCES]
  }
  const resources = (body as { resources: unknown[] }).resources
  if (!resources.length || resources.some((resource) => !CONTENT_RESOURCES.includes(resource as ContentResource))) return null
  return [...new Set(resources as ContentResource[])]
}

export async function POST(request: Request) {
  const secret = getContentRefreshSecret()
  // Deliberately look like a missing route when the runtime secret is absent.
  if (!secret) return json({ error: 'not_found' }, 404)
  if (!authorized(request, secret)) return json({ error: 'unauthorized' }, 401)

  let body: unknown = null
  try {
    body = await request.json()
  } catch {
    // An empty body means refresh all fixed content resources.
  }
  const resources = requestedResources(body)
  if (!resources) return json({ error: 'invalid_resources' }, 400)

  const result = await refreshContentSnapshots(resources)
  if (!result.ok) return json({ error: result.reason }, 502)

  // Refreshing KV/publication data must complete before the ISR entry is made
  // eligible for regeneration, otherwise the next render can reuse old data.
  revalidatePath(HOME_PATH)
  return json({ ok: true, mode: result.mode, resources, revalidated: [HOME_PATH] })
}

export async function GET() {
  return json({ error: 'method_not_allowed' }, 405)
}
