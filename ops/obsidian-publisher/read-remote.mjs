import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import YAML from 'yaml'
// The build pins this internal API to Commonlib 0.1.42, used by LiveSync 1.0.38.
import { DirectFileManipulator } from '@livesync/direct'
import { readContent } from '@livesync/content'
import { setGlobalLogFunction } from 'octagonal-wheels/common/logger'
import { localAttachmentTargets, publishSection, readOnlyFetch, resolveAttachment, safeBlogPath } from './read-policy.mjs'
import { GALLERY_CONTROL_FILE, parseGalleryControl } from '../../lib/gallery-control.mjs'
import { r2Sources } from '../../lib/r2-media.mjs'
import { exportSay } from './say-export.mjs'
import { advanceSay } from './say-cycle.mjs'
import { exportPosts } from './posts-export.mjs'
import { advanceSnapshot } from './snapshot-cycle.mjs'
import { POSTS_MEDIA_PATH, POSTS_SNAPSHOT_PATH, parsePostsSnapshot, postSnapshotMedia } from '../../lib/posts-contract.mjs'
import { notifyInternational } from './revalidate-international.mjs'

setGlobalLogFunction(() => {})
const counters = { reads: 0, blocked: 0 }
const configPath = process.env.LIVESYNC_READER_CONFIG
const outputRoot = process.env.LIVESYNC_EXPORT_ROOT
const sayDryRun = process.argv.includes('--say-dry-run')
const sayOnly = sayDryRun || process.argv.includes('--say-only')
const postsDryRun = process.argv.includes('--posts-dry-run')
const postsOnly = postsDryRun || process.argv.includes('--posts-only')
const dynamicPosts = process.env.OBSIDIAN_POSTS_DYNAMIC === '1'
const MAX_ATTACHMENT_SIZE = 50 * 1024 * 1024
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

async function main() {
  if (!configPath || (!sayOnly && !postsOnly && !outputRoot) || (sayOnly && postsOnly)) {
    throw new Error('Reader configuration or export mode is invalid')
  }
  const options = JSON.parse(await fs.readFile(configPath, 'utf8'))
  const databaseUrl = `${options.url.replace(/\/+$/, '')}/${encodeURIComponent(options.database)}`
  const connection = new DirectFileManipulator(options, {
    fetch: readOnlyFetch(databaseUrl, counters),
  })
  let staging
  try {
    await connection.ready.promise
    const database = connection.liveSyncLocalDB.localDatabase
    const enumerate = () => connection.enumerateAllNormalDocs({ metaOnly: true })
    const checkRevision = async (meta) => {
      if (meta._conflicts?.length) throw new Error('An article or attachment has unresolved revisions')
      const raw = await database.get(meta._id, { conflicts: true })
      if (raw._rev !== meta._rev || raw._conflicts?.length) throw new Error('Source changed or has unresolved conflicts; retry later')
    }
    const read = async (meta) => {
      await checkRevision(meta)
      const entry = await connection.getByMeta(meta)
      const content = readContent(entry)
      const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content)
      if (Number.isFinite(meta.size) && buffer.length !== meta.size) throw new Error('File size differs from synchronized metadata')
      return buffer
    }
    if (sayOnly) {
      staging = await fs.mkdtemp(path.join(process.env.RUNTIME_DIRECTORY || os.tmpdir(), 'say-'))
      const snapshot = await exportSay({ database, enumerate, checkRevision, read, staging, counters })
      const phase = sayDryRun ? 'dry_run' : await advanceSay(snapshot, staging, {
        url: process.env.SAY_PUBLISH_URL,
        token: process.env.SAY_PUBLISH_TOKEN,
        stateDir: process.env.STATE_DIRECTORY,
        mainland: { resource: 'say' },
        onPublished: () => notifyInternational(['say']),
      })
      console.log(JSON.stringify({ phase, count: snapshot.entries.length, revision: snapshot.revision, counters }))
      return
    }
    if (postsOnly) {
      staging = await fs.mkdtemp(path.join(process.env.RUNTIME_DIRECTORY || os.tmpdir(), 'posts-'))
      const snapshot = await exportPosts({ database, enumerate, checkRevision, read, staging, counters })
      const phase = postsDryRun ? 'dry_run' : await advanceSnapshot(snapshot, staging, {
        url: process.env.POSTS_PUBLISH_URL,
        token: process.env.POSTS_PUBLISH_TOKEN,
        stateDir: process.env.STATE_DIRECTORY,
        allowInitialEmpty: process.env.POSTS_ALLOW_EMPTY_INITIAL === '1',
        mainland: { resource: 'posts' },
        onPublished: () => notifyInternational(['posts']),
      }, {
        snapshotPath: POSTS_SNAPSHOT_PATH, mediaPath: POSTS_MEDIA_PATH,
        parseSnapshot: parsePostsSnapshot, mediaIds: postSnapshotMedia,
      })
      console.log(JSON.stringify({ phase, count: snapshot.entries.length, attachments: postSnapshotMedia(snapshot).size,
        revision: snapshot.revision, counters, ...(postsDryRun ? { slugs: snapshot.entries.map((post) => post.slug) } : {}) }))
      return
    }
    const before = (await database.info()).update_seq
    const metadata = new Map()
    let scanned = 0
    const blogPaths = []
    for await (const entry of enumerate()) {
      scanned += 1
      if (entry.deleted || entry._deleted) continue
      if (/^blog\//i.test(entry.path || '')) blogPaths.push(entry.path)
      const filePath = safeBlogPath(entry.path)
      if (filePath) metadata.set(filePath, entry)
    }
    if (process.argv.includes('--audit')) {
      const documents = []
      for (const [filePath, meta] of metadata) {
        if (!publishSection(filePath)) continue
        const entry = await connection.getByMeta(meta)
        const text = readContent(entry)
        const match = typeof text === 'string' ? text.match(FRONTMATTER) : null
        documents.push({ filePath, type: entry.type, bytes: Buffer.byteLength(text),
          sha256: createHash('sha256').update(text).digest('hex'),
          frontmatter: !!match, published: match ? YAML.parse(match[1])?.published : null })
      }
      console.log(JSON.stringify({ scanned, blogPaths, documents, counters }))
      return
    }
    const root = path.resolve(outputRoot)
    await fs.mkdir(root, { recursive: true, mode: 0o700 })
    staging = await fs.mkdtemp(path.join(root, '.snapshot-'))
    const counts = { posts: 0, gallery: 0 }
    for (const section of Object.keys(counts)) await fs.mkdir(path.join(staging, 'Blog', section), { recursive: true })
    const files = []
    const attachments = new Set()
    const markdownCache = new Map()
    const readMarkdown = async (filePath, meta) => {
      if (!markdownCache.has(filePath)) markdownCache.set(filePath, await read(meta))
      return markdownCache.get(filePath)
    }
    const save = async (filePath, buffer) => {
      const destination = path.join(staging, filePath)
      await fs.mkdir(path.dirname(destination), { recursive: true })
      await fs.writeFile(destination, buffer, { mode: 0o600 })
      files.push({ path: filePath, sha256: createHash('sha256').update(buffer).digest('hex'), bytes: buffer.length })
    }

    const protectedR2Sources = new Set()
    let r2CleanupSafe = true
    let managedAlbumIds = []
    for (const [filePath, meta] of metadata) {
      if (!filePath.endsWith('.md') || filePath.startsWith('Blog/templates/')) continue
      try {
        const source = (await readMarkdown(filePath, meta)).toString('utf8')
        const match = source.match(FRONTMATTER)
        let data = {}
        let body = source
        if (match) {
          body = source.slice(match[0].length)
          try {
            data = YAML.parse(match[1]) || {}
          } catch {
            // Conservatively keep every URL in a malformed draft alive.
            body = source
          }
          if (filePath === `Blog/${GALLERY_CONTROL_FILE}`) {
            managedAlbumIds = parseGalleryControl(source).albumIds
          }
        }
        for (const value of r2Sources(body, data)) protectedR2Sources.add(value)
      } catch {
        // A conflicted draft must not fail publication, but cleanup cannot run
        // safely without a complete reference scan.
        r2CleanupSafe = false
      }
    }

    for (const [filePath, meta] of [...metadata].sort(([left], [right]) => left.localeCompare(right))) {
      const section = publishSection(filePath)
      if (!section || (dynamicPosts && section === 'posts')) continue
      const buffer = await readMarkdown(filePath, meta)
      const source = buffer.toString('utf8')
      const match = source.match(FRONTMATTER)
      if (!match) continue
      let data
      try { data = YAML.parse(match[1]) || {} } catch { throw new Error('A Blog article has invalid frontmatter') }
      if (filePath === `Blog/${GALLERY_CONTROL_FILE}`) {
        parseGalleryControl(source)
        await save(filePath, buffer)
        continue
      }
      if (data.published !== true) continue
      for (const target of localAttachmentTargets(source.slice(match[0].length), data)) {
        attachments.add(resolveAttachment(target, filePath, metadata))
      }
      await save(filePath, buffer)
      counts[section] += 1
    }
    if (!Object.values(counts).some(Boolean) && !files.some((file) => file.path === `Blog/${GALLERY_CONTROL_FILE}`)) {
      throw new Error('No published content found; preserving the current site')
    }
    for (const attachment of [...attachments].sort()) {
      const meta = metadata.get(attachment)
      if (meta.size > MAX_ATTACHMENT_SIZE) throw new Error('A referenced attachment exceeds the 50 MiB publishing limit')
      const buffer = await read(meta)
      if (buffer.length > MAX_ATTACHMENT_SIZE) throw new Error('A referenced attachment exceeds the 50 MiB publishing limit')
      await save(attachment, buffer)
    }
    const after = (await database.info()).update_seq
    if (String(before) !== String(after)) throw new Error('Database changed during export; retry after synchronization settles')
    if (counters.blocked) throw new Error('The official reader attempted a blocked write')
    const fingerprint = createHash('sha256').update(JSON.stringify(files)).digest('hex')
    await fs.writeFile(path.join(staging, 'manifest.json'), JSON.stringify({
      ...counts, attachments: attachments.size, fingerprint, files, counters,
      r2ProtectedSources: [...protectedR2Sources].sort(),
      r2CleanupSafe,
      managedAlbumIds,
      observedAt: new Date().toISOString(),
    }, null, 2), { mode: 0o600 })
    const current = path.join(root, 'current')
    const previous = path.join(root, 'previous')
    await fs.rm(previous, { force: true, recursive: true })
    if (await fs.stat(current).catch(() => false)) await fs.rename(current, previous)
    await fs.rename(staging, current)
    staging = null
    await fs.rm(previous, { force: true, recursive: true })
    console.log(JSON.stringify({ ...counts, attachments: attachments.size, fingerprint, counters }))
  } finally {
    if (staging) await fs.rm(staging, { recursive: true, force: true })
    await Promise.race([connection.close(), new Promise((resolve) => setTimeout(resolve, 3000))])
  }
}

main().then(() => process.exit(0)).catch(async (error) => {
  if (((sayOnly && !sayDryRun) || (postsOnly && !postsDryRun)) && process.env.STATE_DIRECTORY) {
    await fs.rm(path.join(process.env.STATE_DIRECTORY, 'candidate.json'), { force: true }).catch(() => {})
  }
  if (process.env.LIVESYNC_READER_DIAGNOSTIC_FILE) {
    await fs.writeFile(process.env.LIVESYNC_READER_DIAGNOSTIC_FILE,
      JSON.stringify({ name: error.name, message: error.message, stack: error.stack, counters }),
      { mode: 0o600 })
  }
  // Library exceptions can contain credentials or note data. Keep details off shared logs.
  console.error(postsOnly ? 'Posts cycle failed; verify the source, configuration or Cloudflare connection.' :
    sayOnly ? 'Say cycle failed; verify the source or Cloudflare connection.' :
    'LiveSync export failed; previous published snapshot preserved.')
  process.exit(1)
})
