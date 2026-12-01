import { createHash } from 'node:crypto'

export const sha256 = (value) => createHash('sha256').update(value).digest('hex')
export const snapshotOf = (entries) => ({
  version: 1, complete: true, revision: sha256(JSON.stringify(entries)), entries,
})
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf4EAAAAASUVORK5CYII=', 'base64')

export function memoryBucket() {
  const objects = new Map()
  const head = async (key) => objects.get(key) ?? null
  return {
    head,
    async get(key) {
      const object = await head(key)
      if (!object) return null
      return {
        ...object, body: new Response(object.bytes).body,
        json: async () => JSON.parse(object.bytes.toString('utf8')),
      }
    },
    async put(key, value, { onlyIf, httpMetadata } = {}) {
      const active = objects.get(key)
      if ((onlyIf?.etagDoesNotMatch === '*' && active) ||
          (onlyIf?.etagMatches && onlyIf.etagMatches !== active?.etag)) return null
      const bytes = Buffer.from(value)
      const object = { bytes, size: bytes.length, etag: sha256(bytes), httpMetadata }
      objects.set(key, object)
      return object
    },
  }
}
