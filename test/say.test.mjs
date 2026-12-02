import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import worker from '../cloudflare/say/worker.mjs'
import { exportSay } from '../ops/obsidian-publisher/say-export.mjs'
import { advanceSay } from '../ops/obsidian-publisher/say-cycle.mjs'
import { publishSection } from '../ops/obsidian-publisher/read-policy.mjs'
import { memoryBucket, png, sha256, snapshotOf } from './helpers/say-r2.mjs'

const origin = 'https://say.example.com'
const token = 'fixture-only-token'
const image = sha256(png)
const mediaUrl = `/v1/media/${image}`
const snapshotUrl = '/v1/snapshot'
const notePath = 'Blog/say/one.md'
const source = (body, published = 'true', fields = 'id: one\ndate: 2026-12-02') =>
  `---\n${fields}\npublished: ${published}\n---\n${body}\n`
const note = (filePath, text, extra = {}) => ({
  path: filePath, bytes: Buffer.from(text), ctime: Date.parse('2026-12-01T18:00:00Z'), ...extra,
})
const anchor = note('Blog/posts/existing.md', 'existing')
const visibleImage = note('Blog/attachments/中文 (1).png', png)
const entry = (text) => ({ id: 'one', title: '', date: '2026-12-02', parts: [{ text }] })

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'say-test-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const staging = path.join(directory, 'stage')
  await fs.mkdir(staging)
  const stateDir = path.join(directory, 'state')
  const bucket = memoryBucket()
  const env = { SAY_BUCKET: bucket, SAY_PUBLISH_TOKEN: token }
  const request = (url, init) => worker.fetch(new Request(new URL(url, origin), init), env)
  const build = (docs, options = {}) => exportSay({
    database: { info: async () => ({ update_seq: '2-g1AAA' }) },
    enumerate: async function* () { yield* docs },
    checkRevision: async () => {},
    read: async (meta) => meta.bytes,
    staging,
    counters: { blocked: 0 },
    ...options,
  })
  return { staging, stateDir, bucket, request, build }
}

function put(body, precondition = { 'If-None-Match': '*' }) {
  return { method: 'PUT', headers: { Authorization: `Bearer ${token}`, ...precondition }, body }
}

test('say export uses strict boolean opt-in, only reads public images and preserves content order', async (t) => {
  const { build, staging } = await fixture(t)
  const reads = []
  const result = await build([
    anchor, visibleImage,
    note('Blog/attachments/draft.png', png),
    note('Blog/say/one.md', source('随手拍\n第二行\n![[中文 (1).png|300]]\n图片后面的字\n%% ![[draft.png]] %%')),
    note('Blog/say/image-only.md', source('![替代文本](<../attachments/中文%20(1).png>)', 'true', 'id: two')),
    note('Blog/say/plain.md', source('纯文字\n`![[draft.png]]`', 'true', 'id: three\ndate: 2026-12-01')),
    note('Blog/say/draft.md', source('草稿 ![[draft.png]]', 'false')),
    note('Blog/say/string.md', source('字符串不是布尔值 ![[missing.png]]', '"true"')),
    note('Blog/say/number.md', source('数值也不发布', '1')),
    note('Blog/say/no-properties.md', 'no metadata'),
    note('Blog/say/sub/draft.md', source('不在发布目录')),
    note('Other/say/one.md', source('另一个目录')),
  ], { read: async (meta) => { reads.push(meta.path); return meta.bytes } })
  assert.deepEqual(result.entries, [
    { ...entry('随手拍\n第二行'), parts: [
      { text: '随手拍\n第二行' }, { image, alt: '' }, { text: '图片后面的字' },
    ] },
    { ...entry(''), id: 'two', parts: [{ image, alt: '替代文本' }] },
    { id: 'three', title: '', date: '2026-12-01', parts: [{ text: '纯文字\n`![[draft.png]]`' }] },
  ])
  assert.deepEqual(await fs.readdir(staging), [image])
  assert.deepEqual(reads.filter((file) => file.startsWith('Blog/attachments/')), [visibleImage.path])
  assert.ok(!reads.includes(anchor.path))
  assert.equal(publishSection(notePath), null, 'legacy Git exporter excludes say notes')
})

test('edits and renames retain explicit IDs; a complete export can withdraw the last entry', async (t) => {
  const { build } = await fixture(t)
  const previous = await build([anchor, note(notePath, source('初稿'))])
  const renamed = await build([anchor, note('Blog/say/新文件名.md', source('改过的内容'))])
  assert.equal(previous.entries[0].id, renamed.entries[0].id)
  assert.notEqual(previous.revision, renamed.revision)
  assert.deepEqual(await build([anchor, note(notePath, source('初稿', 'false'))]), snapshotOf([]))
  assert.deepEqual(await build([anchor, note(notePath, '---\n---\n无发布属性')]), snapshotOf([]))
  assert.deepEqual(await build([anchor]), snapshotOf([]))
  assert.deepEqual(await build([anchor, note(notePath, '', { deleted: true })]), snapshotOf([]))
})

test('a legacy path-derived link survives a rename once its current ID is saved in frontmatter', async (t) => {
  const { build } = await fixture(t)
  const fields = 'title: 冬日随记\ndate: 2026-12-02'
  const before = await build([anchor, note(notePath, source('同一篇说说', 'true', fields))])
  const [entry] = before.entries
  assert.match(entry.id, /^note-[a-f0-9]{32}$/)
  const pinned = source('同一篇说说', 'true', `${fields}\nid: "${entry.id}"`)
  assert.deepEqual(await build([anchor, note(notePath, pinned)]), before)
  assert.deepEqual(await build([anchor, note('Blog/say/2026-12-02 冬日随记.md', pinned)]), before)
})

test('incomplete or conflicting exports fail before an empty or partial snapshot can be returned', async (t) => {
  const { build } = await fixture(t)
  await assert.rejects(build([]), /existing Blog/)
  await assert.rejects(build([visibleImage]), /existing Blog/)
  await assert.rejects(build([anchor], { read: async () => { throw new Error('decrypt failure') } }), /decrypt failure/)
  for (const invalid of [
    '---\npublished: true\n',
    source('已发布但缺少附件 ![[missing.png]]'),
    source('![[outside.png]]'),
    source('文字 %% 未关闭的 Obsidian 注释'),
    source('', 'true'),
    source('有文字', 'true', 'id: one\ndate: 2026-02-31'),
  ]) {
    await assert.rejects(build([anchor, note(notePath, invalid), note('Private/outside.png', png)]))
  }
  await assert.rejects(build([anchor], {
    enumerate: async function* () { yield anchor; throw new Error('partial scan') },
  }), /partial scan/)
  await assert.rejects(build([anchor, note(notePath, '', { deleted: true })], {
    checkRevision: async () => { throw new Error('delete conflict') },
  }), /delete conflict/)
  let sequence = 1
  await assert.rejects(build([anchor], { database: { info: async () => ({ update_seq: sequence++ }) } }), /LiveSync changed/)
  await assert.rejects(build([anchor, note(notePath, source('one')), note('Blog/say/two.md', source('two'))]), /Invalid say snapshot/)
})

test('publisher updates a Worker snapshot only after stability and withdraws the last post and its media', async (t) => {
  const { build, request, staging, stateDir } = await fixture(t)
  const calls = []
  const run = (snapshot, now) => advanceSay(snapshot, staging, {
    url: origin, token, stateDir, now,
    transport: (url, init) => { calls.push([init.method || 'GET', url.pathname]); return request(url, init) },
  })
  const first = await build([anchor, note(notePath, source('第一张图 ![[中文 (1).png]]')), visibleImage])
  assert.equal(await run(first, 100), 'waiting_for_stability')
  assert.equal(await run(first, 90_099), 'waiting_for_stability')
  assert.deepEqual(calls, [])
  assert.equal(await run(first, 90_100), 'published')
  assert.deepEqual(calls, [['GET', snapshotUrl], ['PUT', mediaUrl], ['PUT', snapshotUrl]])
  const response = await request(mediaUrl)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png)
  assert.equal(await run(first, 90_200), 'idle')
  const edited = await build([anchor, note('Blog/say/renamed.md', source('更新 ![[中文 (1).png]]')), visibleImage])
  assert.equal(await run(edited, 100_000), 'waiting_for_stability')
  assert.equal(await run(edited, 190_000), 'published')
  assert.equal((await (await request(snapshotUrl)).json()).entries[0].id, 'one')
  assert.equal(calls.filter(([method, path]) => method === 'PUT' && path === mediaUrl).length, 1)
  const empty = await build([anchor])
  assert.equal(await run(empty, 200_000), 'waiting_for_stability')
  assert.equal(await run(empty, 290_000), 'published')
  assert.deepEqual(await (await request(snapshotUrl)).json(), empty)
  assert.equal((await request(mediaUrl)).status, 404)
})

test('Worker rejects unauthorized, malformed, stale and incomplete writes and keeps staged bytes private', async (t) => {
  const { request, bucket } = await fixture(t)
  const current = snapshotOf([entry('正常版本')])
  const mixed = snapshotOf([{ ...entry('图文'), parts: [{ text: '图文' }, { image, alt: '' }] }])
  assert.equal((await request(snapshotUrl, { method: 'PUT', body: JSON.stringify(current) })).status, 401)
  assert.equal((await request(snapshotUrl, put(JSON.stringify(current)))).status, 200)
  const match = { 'If-Match': `"${current.revision}"` }
  assert.equal((await request(snapshotUrl, put(JSON.stringify({ ...mixed, complete: false }), match))).status, 422)
  assert.equal((await request(snapshotUrl, put(JSON.stringify({ ...mixed, revision: current.revision }), match))).status, 422)
  assert.equal((await request(snapshotUrl, put(JSON.stringify(mixed), match))).status, 422)
  assert.equal((await request(mediaUrl, put('invalid image'))).status, 422)
  assert.equal((await request(mediaUrl, put(png))).status, 200)
  assert.ok(await bucket.head(`media/${image}`))
  assert.equal((await request(mediaUrl)).status, 404)
  assert.deepEqual(await (await request(snapshotUrl)).json(), current)
  const second = snapshotOf([entry('并发另一个版本')])
  const responses = await Promise.all([mixed, second].map((data) => request(snapshotUrl, put(JSON.stringify(data), match))))
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 412])
  const active = await (await request(snapshotUrl)).json()
  assert.ok([mixed.revision, second.revision].includes(active.revision))
  assert.equal((await request(snapshotUrl, put(JSON.stringify(snapshotOf([])), match))).status, 412)
  assert.deepEqual(await (await request(snapshotUrl)).json(), active)
})
