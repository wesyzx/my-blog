export interface LiveListPage<T> {
  items: T[]
  page: number
  totalPages: number
}

export function listResponse<T, U>(
  request: Request,
  items: T[] | null,
  pageSize: number,
  preview: (item: T) => U,
) {
  const headers = { 'Cache-Control': 'no-store, max-age=0' }
  if (!items) return Response.json(null, { status: 503, headers })
  const requested = Number(new URL(request.url).searchParams.get('page'))
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize))
  const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, totalPages) : 1
  const start = (page - 1) * pageSize
  return Response.json({ items: items.slice(start, start + pageSize).map(preview), page, totalPages } satisfies LiveListPage<U>, { headers })
}
