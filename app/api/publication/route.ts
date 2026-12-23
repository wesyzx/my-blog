import { revalidatePath } from 'next/cache'
import { publishMainland } from '@/lib/mainland-publication.mjs'

export async function POST(request: Request) {
  return publishMainland(request, process.env.MAINLAND_PUBLICATION_SECRET, () => revalidatePath('/home-public'))
}
