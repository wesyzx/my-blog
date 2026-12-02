import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import worker from '../cloudflare/posts/worker.mjs'
import { exportPosts } from '../ops/obsidian-publisher/posts-export.mjs'
import { advanceSnapshot } from '../ops/obsidian-publisher/snapshot-cycle.mjs'
import { POSTS_MEDIA_PATH, POSTS_SNAPSHOT_PATH, parsePostsSnapshot, postSnapshotMedia } from '../lib/posts-contract.mjs'
import { memoryBucket, png, sha256, snapshotOf } from './helpers/say-r2.mjs'

const origin = 'https://posts.example.test'
const photo = sha256(png)
const imageUrl = `/posts/media/${photo}`
const note = (body, { published = true, title = '旧博文' } = {}) =>
  `---\npublished: ${published}\ntitle: ${title}\nslug: 旧链接\ndate: 2026-10-21\n---\n${body}`
const post = (changes = {}) => ({
  slug: '旧链接', title: '旧博文', date: '2026-10-21', category: '未分类', tags: [], excerpt: '',
  cover: '', published: true, content: '', media: [], ...changes,
})
const contract = {
  snapshotPath: POSTS_SNAPSHOT_PATH, mediaPath: POSTS_MEDIA_PATH,
  parseSnapshot: parsePostsSnapshot, mediaIds: postSnapshotMedia,
}

async function fixture(t) {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'live-posts-'))
  t.after(() => fs.rm(staging, { recursive: true, force: true }))
  const sources = new Map()
  const readPaths = []
  let sequence = 1
  return {
    staging, sources, readPaths,
    async scan({ change = false, blocked = 0 } = {}) {
      const counters = { blocked }
      return exportPosts({
        staging, counters,
        database: { info: async () => ({ update_seq: sequence }) },
        async *enumerate() { for (const path of sources.keys()) yield { path } },
        async checkRevision() {},
        async read(meta) {
          readPaths.push(meta.path)
          if (change) sequence++
          return Buffer.from(sources.get(meta.path))
        },
      })
    },
  }
}

function api() {
  const token = crypto.randomUUID()
  const env = { POSTS_BUCKET: memoryBucket(), POSTS_PUBLISH_TOKEN: token }
  const transport = (url, init) => worker.fetch(new Request(new URL(url, origin), init), env)
  const put = (url, body, preconditions = {}, token = env.POSTS_PUBLISH_TOKEN) => transport(url, {
    method: 'PUT', body, headers: { Authorization: `Bearer ${token}`, ...preconditions },
  })
  return { token, transport, put }
}

test('exports approved notes, rewrites covers and attachments, and preserves an explicit Unicode slug across rename', async (t) => {
  const f = await fixture(t)
  const pdf = Buffer.from('%PDF-1.7\nfixture\n%%EOF')
  const file = 'Blog/posts/原题.md'
  f.sources.set(file, note([
    '%% 隐藏注释 %%', '', '## 正文', '', '![[相片 1.png|相片]]', '', '![参考图][photo]', '',
    '[下载](../attachments/manual.pdf)', '', '[安全策略](javascript:alert(1))', '',
    '`![[ignored.png]]`', '', '[photo]: <../attachments/相片 1.png>',
  ].join('\n')).replace('slug: 旧链接', 'cover: "[[相片 1.png]]"\nslug: 旧链接'))
  f.sources.set('Blog/attachments/相片 1.png', png)
  f.sources.set('Blog/attachments/manual.pdf', pdf)
  f.sources.set('Blog/posts/草稿.md', note('![[draft.png]]', { published: '"true"' }))
  f.sources.set('Blog/attachments/draft.png', png)
  const initial = await f.scan()
  assert.equal(initial.entries.length, 1)
  assert.equal(initial.entries[0].slug, '旧链接')
  assert.equal(initial.entries[0].cover, imageUrl)
  assert.deepEqual(initial.entries[0].media, [photo, sha256(pdf)].sort())
  assert.match(initial.entries[0].content, /## 正文/)
  assert.doesNotMatch(initial.entries[0].content, /隐藏注释|javascript:|\.\.\/attachments/)
  assert.ok(!f.readPaths.includes('Blog/attachments/draft.png'))
  assert.deepEqual((await fs.readdir(f.staging)).sort(), [photo, sha256(pdf)].sort())
  f.sources.delete(file)
  f.sources.set('Blog/posts/新题.md', note('修改后', { title: '新博文' }))
  const edited = await f.scan()
  assert.equal(edited.entries[0].slug, initial.entries[0].slug)
  assert.notEqual(edited.revision, initial.revision)
  f.sources.clear()
  await assert.rejects(f.scan(), /No readable anchor/)
  f.sources.set('Blog/gallery/anchor.md', 'existing vault')
  assert.deepEqual((await f.scan()).entries, [])
})

test('blocks incomplete scans, missing media, unexpected bytes, and duplicate slugs', async (t) => {
  const f = await fixture(t)
  const file = 'Blog/posts/博文.md'
  f.sources.set(file, note('![[相片.png]]'))
  await assert.rejects(f.scan(), /missing attachment/)
  f.sources.set('Blog/attachments/相片.png', Buffer.from('<svg onload="alert(1)"/>'))
  await assert.rejects(f.scan(), /Invalid post attachment/)
  f.sources.set('Blog/attachments/相片.png', png)
  await assert.rejects(f.scan({ change: true }), /LiveSync changed/)
  await assert.rejects(f.scan({ blocked: 1 }), /unexpected write/)
  f.sources.set('Blog/posts/另一篇.md', note('Different'))
  await assert.rejects(f.scan(), /Duplicate published post slug/)
})

test('rejects unauthorized writes, checks attachment references, and commits one concurrent revision', async () => {
  const { transport, put } = api()
  const media = `${POSTS_MEDIA_PATH}${photo}`
  const snapshot = snapshotOf([post({ content: `![photo](${imageUrl})`, media: [photo] })])
  const send = (snapshot, preconditions) => put(POSTS_SNAPSHOT_PATH, JSON.stringify(snapshot), preconditions)
  const first = { 'If-None-Match': '*' }
  assert.equal((await put(media, png, {}, 'denied')).status, 401)
  assert.equal((await put(media, Buffer.from('invalid'))).status, 422)
  assert.equal((await send(snapshot, first)).status, 422)
  assert.equal((await put(media, png)).status, 200)
  assert.equal((await transport(media)).status, 404)
  assert.equal((await send(snapshotOf([post({ media: [photo] })]), first)).status, 422)
  assert.equal((await send(snapshot, first)).status, 200)
  const served = await transport(media)
  assert.equal(served.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), png)
  const next = { 'If-Match': `"${snapshot.revision}"` }
  const status = await Promise.all([
    send(snapshotOf([post({ title: 'Edit A' })]), next),
    send(snapshotOf([post({ title: 'Edit B' })]), next),
  ])
  assert.deepEqual(status.map((response) => response.status).sort(), [200, 412])
  assert.equal((await transport(media)).status, 404)
  assert.equal((await send(snapshotOf([]), next)).status, 412)
})

test('publishes, edits and withdraws with one stable snapshot at a time and gates an initial empty cutover', async (t) => {
  const f = await fixture(t)
  const { token, transport } = api()
  const stateDir = path.join(f.staging, 'state')
  const file = 'Blog/posts/文章.md'
  f.sources.set(file, note('draft', { published: false }))
  const advance = (snapshot, now) => advanceSnapshot(snapshot, f.staging, {
    url: origin, token, transport, stateDir, now, allowInitialEmpty: false,
  }, contract)
  const empty = await f.scan()
  assert.equal(await advance(empty, 0), 'waiting_for_stability')
  await assert.rejects(advance(empty, 90_000), /empty publication/)
  f.sources.set(file, note('published ![[pic.png]]'))
  f.sources.set('Blog/attachments/pic.png', png)
  const first = await f.scan()
  assert.equal(await advance(first, 100_000), 'waiting_for_stability')
  assert.equal(await advance(first, 190_000), 'published')
  assert.equal(await advance(first, 200_000), 'idle')
  f.sources.set(file, note('edited'))
  const edited = await f.scan()
  assert.equal(await advance(edited, 210_000), 'waiting_for_stability')
  assert.equal(await advance(edited, 300_000), 'published')
  assert.equal((await transport(POSTS_MEDIA_PATH + photo)).status, 404)
  f.sources.set(file, note('withdrawn', { published: false }))
  const withdrawn = await f.scan()
  assert.equal(await advance(withdrawn, 310_000), 'waiting_for_stability')
  assert.equal(await advance(withdrawn, 400_000), 'published')
  assert.deepEqual((await (await transport(POSTS_SNAPSHOT_PATH)).json()).entries, [])
})
