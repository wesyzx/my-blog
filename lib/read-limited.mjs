/** @param {Request | Response} request @param {number} limit */
export async function readLimited(request, limit) {
  const size = Number(request.headers.get('Content-Length'))
  if (size > limit) return null
  const stream = request.body?.getReader()
  if (!stream) return null
  const chunks = []
  let length = 0
  for (;;) {
    const { done, value } = await stream.read()
    if (done) break
    length += value.byteLength
    if (length > limit) {
      await stream.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
