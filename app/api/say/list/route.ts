import { listResponse } from '@/lib/live-list'
import { getSayData } from '@/lib/say'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const data = await getSayData()
  return listResponse(request, data?.entries ?? null, 12, (entry) => entry)
}
