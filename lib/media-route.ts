/** Public same-site image route. Development keeps the existing local routes. */
export function edgeMediaUrl(source: 'shelf' | 'say' | 'posts', digest: string) {
  const enabled = process.env.EDGE_MEDIA_ROUTE_ENABLED === '1' ||
    (process.env.NODE_ENV === 'production' && process.env.EDGE_MEDIA_ROUTE_ENABLED !== '0')
  return enabled ? `/edge/media/${source}/v1/media/${digest}` : null
}
