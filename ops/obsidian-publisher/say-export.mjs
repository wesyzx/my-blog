import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fromMarkdown } from 'mdast-util-from-markdown'
import YAML from 'yaml'
import { decodeAttachmentTarget, WIKI_EMBED_PATTERN } from '../../lib/obsidian-attachments.mjs'
import { MAX_SAY_IMAGE_BYTES, MAX_SAY_SNAPSHOT_BYTES, SAY_ID, parseSaySnapshot, sayImageType } from '../../lib/say-contract.mjs'
import { resolveAttachment, safeBlogPath } from './read-policy.mjs'

const SAY_NOTE = /^Blog\/say\/[^/]+\.md$/
const FRONTMATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)/
const decoder = new TextDecoder('utf-8', { fatal: true })
const sha = (value) => createHash('sha256').update(value).digest('hex')

function noteParts(body) {
  const comments = body.split('%%')
  if (comments.length % 2 === 0) throw new Error('An Obsidian comment is not closed')
  const source = comments.filter((_, index) => index % 2 === 0).join('')
  const images = []
  const excluded = []
  function visit(node) {
    const { start, end } = node.position
    if (['image', 'code', 'inlineCode', 'html', 'definition'].includes(node.type)) {
      excluded.push([start.offset, end.offset])
      if (node.type === 'image') images.push({ start: start.offset, end: end.offset, target: node.url, alt: node.alt })
      return
    }
    for (const child of node.children || []) visit(child)
  }
  visit(fromMarkdown(source))
  for (const match of source.matchAll(WIKI_EMBED_PATTERN)) {
    const start = match.index
    const end = start + match[0].length
    const escapes = source.slice(0, start).match(/\\+$/)?.[0].length || 0
    if (escapes % 2 || excluded.some(([from, to]) => from < end && to > start)) continue
    const alt = match[2]?.trim() || ''
    images.push({ start, end, target: match[1], alt: /^\d+(?:x\d+)?$/.test(alt) ? '' : alt })
  }
  const parts = []
  let end = 0
  for (const image of images.sort((left, right) => left.start - right.start)) {
    const text = source.slice(end, image.start).trim()
    if (text) parts.push({ text })
    parts.push({ target: decodeAttachmentTarget(image.target.trim()), alt: (image.alt || '').slice(0, 300) })
    end = image.end
  }
  const text = source.slice(end).trim()
  if (text) parts.push({ text })
  return parts
}

export async function exportSay({ database, enumerate, checkRevision, read, staging, counters }) {
  const before = (await database.info()).update_seq
  if (before === undefined || before === null) throw new Error('LiveSync sequence is unavailable')
  const notes = new Map()
  const attachments = new Map()
  let existingBlogNote
  for await (const entry of enumerate()) {
    const filePath = safeBlogPath(entry.path)
    if (!filePath) continue
    if (SAY_NOTE.test(filePath)) {
      if (notes.has(filePath)) throw new Error('Duplicate say note path')
      notes.set(filePath, entry)
    } else if (!(entry.deleted || entry._deleted)) {
      if (!existingBlogNote && filePath.endsWith('.md') && !filePath.startsWith('Blog/attachments/')) existingBlogNote = entry
      if (filePath.startsWith('Blog/attachments/')) {
        if (attachments.has(filePath)) throw new Error('Duplicate attachment path')
        attachments.set(filePath, entry)
      }
    }
  }
  if (!notes.size) {
    if (!existingBlogNote) throw new Error('No readable anchor in the existing Blog directory')
    // Require evidence that the correct, decryptable vault was scanned before clearing all entries.
    await read(existingBlogNote)
  }

  const byPath = new Map()
  const media = new Set()
  async function imageId(target, filePath) {
    const source = resolveAttachment(target, filePath, attachments)
    if (byPath.has(source)) return byPath.get(source)
    const meta = attachments.get(source)
    if (meta.size > MAX_SAY_IMAGE_BYTES) throw new Error('Say image exceeds the publishing limit')
    const bytes = await read(meta)
    if (bytes.length > MAX_SAY_IMAGE_BYTES || !sayImageType(bytes)) throw new Error('Invalid or unsupported say image')
    const id = sha(bytes)
    if (!media.has(id)) await fs.writeFile(path.join(staging, id), bytes, { mode: 0o600 })
    media.add(id)
    byPath.set(source, id)
    return id
  }

  const collected = []
  for (const [filePath, meta] of notes) {
    if (meta.deleted || meta._deleted) {
      await checkRevision(meta)
      continue
    }
    const source = decoder.decode(await read(meta))
    const match = source.match(FRONTMATTER)
    if (!match) {
      if (/^---\r?\n/.test(source)) throw new Error('A say note has unclosed frontmatter')
      continue
    }
    const data = YAML.parse(match[1] || '')
    if (data?.published !== true) continue
    const id = data.id === undefined || data.id === '' ? `note-${sha(filePath).slice(0, 32)}` : data.id
    if (typeof id !== 'string' || !SAY_ID.test(id)) throw new Error('Invalid say ID')
    const created = Number.isFinite(meta.ctime) ? meta.ctime : 0
    const date = data.date ?? (created > 0 ? new Date(created + 8 * 3600_000).toISOString().slice(0, 10) : null)
    const title = typeof data.title === 'string' ? data.title.trim() : ''
    const parts = []
    for (const part of noteParts(source.slice(match[0].length))) {
      if ('text' in part) parts.push(part)
      else parts.push({ image: await imageId(part.target, filePath), alt: part.alt })
    }
    collected.push({ entry: { id, title, date, parts }, created })
  }
  const after = (await database.info()).update_seq
  if (after === undefined || after === null || String(before) !== String(after) || counters.blocked) {
    throw new Error('LiveSync changed during say export or attempted an unexpected write')
  }
  collected.sort((a, b) => String(b.entry.date).localeCompare(String(a.entry.date)) ||
    b.created - a.created || a.entry.id.localeCompare(b.entry.id))
  const entries = collected.map(({ entry }) => entry)
  const snapshot = parseSaySnapshot({ version: 1, complete: true, revision: sha(JSON.stringify(entries)), entries })
  if (!snapshot || Buffer.byteLength(JSON.stringify(snapshot)) > MAX_SAY_SNAPSHOT_BYTES) throw new Error('Invalid say snapshot')
  return snapshot
}
