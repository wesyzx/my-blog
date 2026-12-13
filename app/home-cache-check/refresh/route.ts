import { revalidatePath } from 'next/cache'

export async function POST(request: Request) {
  const secret = process.env.EDGE_KV_REFRESH_SECRET
  if (process.env.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1' || !secret) return new Response(null, { status: 404 })
  if (request.headers.get('authorization') !== 'Bearer ' + secret) return new Response(null, { status: 401 })
  revalidatePath('/home-cache-check/public')
  return new Response(null, { status: 204 })
}
