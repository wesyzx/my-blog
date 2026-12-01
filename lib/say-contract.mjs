/** @typedef {{ text: string } | { image: string, alt: string }} SayPart */
/** @typedef {{ id: string, title: string, date: string, parts: SayPart[] }} SayEntry */
/** @typedef {{ version: 1, complete: true, revision: string, entries: SayEntry[] }} SaySnapshot */

export const SAY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
export const SAY_DIGEST = /^[a-f0-9]{64}$/
export const SAY_SNAPSHOT_PATH = '/v1/snapshot'
export const SAY_MEDIA_PATH = '/v1/media/'
export const MAX_SAY_IMAGE_BYTES = 12 * 1024 * 1024
export const MAX_SAY_SNAPSHOT_BYTES = 4 * 1024 * 1024

/** @param {string} value */
export function sayDateIsValid(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** @param {unknown} value @returns {SaySnapshot | null} */
export function parseSaySnapshot(value) {
  const input = /** @type {Partial<SaySnapshot> | null} */ (value)
  if (input?.version !== 1 || input.complete !== true || typeof input.revision !== 'string' ||
      !SAY_DIGEST.test(input.revision) || !Array.isArray(input.entries)) return null
  const entries = []
  const ids = new Set()
  for (const entry of input.entries) {
    if (typeof entry?.id !== 'string' || !SAY_ID.test(entry.id) || ids.has(entry.id) ||
        typeof entry.title !== 'string' || entry.title.length > 200 ||
        typeof entry.date !== 'string' || !sayDateIsValid(entry.date) ||
        !Array.isArray(entry.parts) || !entry.parts.length) return null
    const parts = []
    for (const part of entry.parts) {
      if (!part || typeof part !== 'object') return null
      if ('text' in part && typeof part.text === 'string' && part.text.trim() && !('image' in part)) {
        parts.push({ text: part.text })
      } else if ('image' in part && typeof part.image === 'string' && SAY_DIGEST.test(part.image) &&
                 typeof part.alt === 'string' && part.alt.length <= 300 && !('text' in part)) {
        parts.push({ image: part.image, alt: part.alt })
      } else {
        return null
      }
    }
    entries.push({ id: entry.id, title: entry.title, date: entry.date, parts })
    ids.add(entry.id)
  }
  return { version: 1, complete: true, revision: input.revision, entries }
}

/** @param {SaySnapshot} snapshot */
export function sayMediaIds(snapshot) {
  return new Set(snapshot.entries.flatMap((entry) =>
    entry.parts.flatMap((part) => 'image' in part ? [part.image] : [])))
}

/** @param {Uint8Array} bytes */
export function sayImageType(bytes) {
  const matches = (/** @type {number} */ offset, /** @type {number[]} */ signature) =>
    signature.every((byte, index) => bytes[offset + index] === byte)
  if (matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (matches(0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (matches(0, [0x47, 0x49, 0x46, 0x38]) && matches(5, [0x61]) && [0x37, 0x39].includes(bytes[4])) return 'image/gif'
  if (matches(0, [0x52, 0x49, 0x46, 0x46]) && matches(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp'
  if (matches(4, [0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69]) && [0x66, 0x73].includes(bytes[11])) return 'image/avif'
  return null
}
