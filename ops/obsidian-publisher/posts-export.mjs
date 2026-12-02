import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { toMarkdown } from 'mdast-util-to-markdown'
import { comparePosts, parseObsidianPosts, postFields, postSlug } from '../../lib/obsidian-content.mjs'
import { decodeAttachmentTarget } from '../../lib/obsidian-attachments.mjs'
import { parsePostMarkdown, safePostUrl, walkMarkdown } from '../../lib/post-markdown.mjs'
import {
  MAX_POST_MEDIA_BYTES, MAX_POSTS_SNAPSHOT_BYTES, POST_IMAGE_TYPES, POST_MEDIA_PREFIX,
  parsePostsSnapshot, postMediaReferences, postMediaType,
} from '../../lib/posts-contract.mjs'
import { publishSection, resolveAttachment, safeBlogPath } from './read-policy.mjs'

const decoder = new TextDecoder('utf-8', { fatal: true })
const sha = (value) => createHash('sha256').update(value).digest('hex')
const localMediaLink = /(?:^|\/)(?:attachments\/)|\.(?:jpe?g|png|gif|webp|avif|pdf)$/i
const mediaExtensions = new Map([
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.gif', 'image/gif'],
  ['.webp', 'image/webp'], ['.avif', 'image/avif'], ['.pdf', 'application/pdf'],
])

function stripComments(source) {
  const slices = source.split('%%')
  if (slices.length % 2 === 0) throw new Error('A published post has an unclosed Obsidian comment')
  return slices.filter((_, index) => index % 2 === 0).join('')
}

function replaceWikiLinks(source, titles) {
  const { root } = parsePostMarkdown(source)
  const protectedRanges = []
  walkMarkdown(root, (node) => {
    if (['code', 'inlineCode', 'html', 'link', 'image', 'definition', 'linkReference', 'imageReference'].includes(node.type)) {
      protectedRanges.push([node.position.start.offset, node.position.end.offset])
    }
  })
  return source.replace(/(!?)\[\[([^\]|\r\n]+?)(?:\|([^\]\r\n]+))?\]\]/g, (whole, embed, target, alias, offset) => {
    if (protectedRanges.some(([start, end]) => start < offset + whole.length && end > offset) ||
        (source.slice(0, offset).match(/\\+$/)?.[0].length ?? 0) % 2) return whole
    const value = target.trim()
    const label = alias?.trim() || (embed ? path.posix.basename(value) : value)
    const chars = label.replace(/[\\\[\]*_`]/g, '\\$&')
    if (embed) {
      const alt = /^\d+(?:x\d+)?$/.test(label) ? '' : chars
      return `![${alt}](<${value.replace(/[<>]/g, encodeURIComponent)}>)`
    }
    const name = value.split('#', 1)[0].replace(/\.md$/i, '')
    const slug = titles.get(name) || titles.get(path.posix.basename(name)) || postSlug(name)
    return slug ? `[${chars}](/posts/${encodeURIComponent(slug)})` : chars
  })
}

async function preparePost(post, titles, publishMedia) {
  const resolve = async (target, image) => {
    // Legacy mirrors may already contain a site-relative link to a Vault image.
    const legacy = target.startsWith('/obsidian/attachments/')
    if (!legacy && /^(?:\/|#|[a-z][a-z0-9+.-]*:)/i.test(target)) {
      if (target.startsWith(POST_MEDIA_PREFIX)) throw new Error('Use the original attachment path in the Vault')
      return safePostUrl(target, image)
    }
    const local = decodeAttachmentTarget(legacy ? target.slice('/obsidian/'.length) : target)
    if (local && (legacy || image || localMediaLink.test(local))) return publishMedia(local, post.filePath, image)
    const slug = titles.get(local.replace(/\.md$/i, ''))
    if (slug) return `/posts/${encodeURIComponent(slug)}`
    return safePostUrl(target, image)
  }
  const { root, definitions } = parsePostMarkdown(replaceWikiLinks(stripComments(post.body), titles))
  const links = []
  walkMarkdown(root, (node) => {
    if ('children' in node) node.children = node.children.filter((child) => child.type !== 'definition')
    if (['image', 'link', 'imageReference', 'linkReference'].includes(node.type)) links.push(node)
  })
  for (const node of links) {
    const target = 'url' in node ? node : definitions.get(node.identifier)
    if (!target) continue
    const image = node.type === 'image' || node.type === 'imageReference'
    const url = await resolve(target.url, image)
    Object.assign(node, { type: image ? 'image' : 'link', url, title: target.title })
  }
  const cover = post.cover.match(/^(?:!)?\[\[([^\]|]+)(?:\|[^\]]+)?\]\]$/)?.[1].trim() ?? post.cover
  const entry = {
    ...postFields(post),
    cover: cover ? await resolve(cover.replace(/^<|>$/g, ''), true) : '',
    published: true,
    content: toMarkdown(root),
  }
  return { ...entry, media: [...postMediaReferences(entry).keys()].sort() }
}

export async function exportPosts({ database, enumerate, checkRevision, read, staging, counters }) {
  const before = (await database.info()).update_seq
  if (before === undefined || before === null) throw new Error('LiveSync sequence is unavailable')
  const notes = new Map()
  const attachments = new Map()
  let anchor
  for await (const entry of enumerate()) {
    const filePath = safeBlogPath(entry.path)
    if (!filePath) continue
    if (publishSection(filePath) === 'posts') {
      if (notes.has(filePath)) throw new Error('Duplicate post note path')
      notes.set(filePath, entry)
    } else if (!entry.deleted && !entry._deleted) {
      if (filePath.startsWith('Blog/attachments/')) {
        if (attachments.has(filePath)) throw new Error('Duplicate attachment path')
        attachments.set(filePath, entry)
      } else if (!anchor && /^Blog\/(?:food|gallery|say)\/[^/]+\.md$/.test(filePath)) anchor = entry
    }
  }

  let readPost = false
  async function* sources() {
    for (const filePath of [...notes.keys()].sort()) {
      const meta = notes.get(filePath)
      if (meta.deleted || meta._deleted) {
        await checkRevision(meta)
      } else {
        const source = decoder.decode(await read(meta))
        readPost = true
        yield { filePath, source }
      }
    }
  }
  const { parsed, titles } = await parseObsidianPosts(sources(), 'posts', { live: true })
  if (!readPost) {
    if (!anchor) throw new Error('No readable anchor in the existing Blog directory')
    await read(anchor)
  }

  const stagedFiles = new Set()
  const byPath = new Map()
  async function publishMedia(target, note, image) {
    const filePath = resolveAttachment(target, note, attachments)
    if (!byPath.has(filePath)) {
      const expected = mediaExtensions.get(path.posix.extname(filePath).toLowerCase())
      const meta = attachments.get(filePath)
      if (!expected || meta.size > MAX_POST_MEDIA_BYTES) throw new Error('Unsupported or oversized post attachment')
      const bytes = await read(meta)
      const type = postMediaType(bytes)
      if (type !== expected || bytes.length > MAX_POST_MEDIA_BYTES) throw new Error('Invalid post attachment type or size')
      const id = sha(bytes)
      if (!stagedFiles.has(id)) await fs.writeFile(path.join(staging, id), bytes, { mode: 0o600 })
      stagedFiles.add(id)
      byPath.set(filePath, { id, type })
    }
    const { id, type } = byPath.get(filePath)
    if (image && !POST_IMAGE_TYPES.has(type)) throw new Error('The cover or embed requires an image')
    return `${POST_MEDIA_PREFIX}${id}`
  }

  const entries = []
  for (const post of parsed) entries.push(await preparePost(post, titles, publishMedia))
  entries.sort(comparePosts)
  const after = (await database.info()).update_seq
  if (after === undefined || after === null || String(before) !== String(after) || counters.blocked) {
    throw new Error('LiveSync changed during post export or attempted an unexpected write')
  }
  const snapshot = parsePostsSnapshot({ version: 1, complete: true, revision: sha(JSON.stringify(entries)), entries })
  if (!snapshot || Buffer.byteLength(JSON.stringify(snapshot)) > MAX_POSTS_SNAPSHOT_BYTES) throw new Error('Invalid post snapshot')
  return snapshot
}
