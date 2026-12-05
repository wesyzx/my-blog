import assert from 'node:assert/strict'
import test from 'node:test'
import worker from '../cloudflare/shelf/worker.mjs'
import {
  SHELF_DIGEST, parseShelfSnapshot, shelfCoverType, shelfCoverUrl, shelfMediaIds,
} from '../lib/shelf-contract.mjs'
import { memoryBucket, png, sha256 } from './helpers/say-r2.mjs'

const origin = 'https://shelf.example.com'
const token = '{{SECRET_shelf_publish}}'
const cover = sha256(png)
const mediaUrl = `/v1/media/${cover}`
const snapshotUrl = '/v1/snapshot'

const item = (overrides = {}) => ({
  id: '31AI7jJtZtITPpGyhw3iwn',
  kind: 'book',
  source: 'neodb',
  title: '平凡的世界',
  creator: '路遥',
  year: '1986',
  cover,
  aspect: 0.6666666666666666,
  colors: {
    bg: '#3f4a4f', fg: '#f4f1ea', band: '#5c6a70',
    bandFg: '#f4f1ea', paper: '#f5f2ec', paperFg: '#1a1814', isDark: true,
  },
  doubanRating: 9,
  ratingCount: 66,
  summary: '一个关于土地与人的故事。',
  url: 'https://neodb.social/book/31AI7jJtZtITPpGyhw3iwn',
  pages: 1200,
  minutes: null,
  myRating: null,
  comment: '',
  status: 'done',
  date: '2026-12-05',
  ...overrides,
})

const snapshot = (items, revision = sha256(JSON.stringify(items))) => ({
  version: 1, complete: true, revision, syncedAt: '2026-12-05T08:09:00.866Z', source: 'neodb', items,
})

function fixture() {
  const bucket = memoryBucket()
  const env = { SHELF_BUCKET: bucket, SHELF_PUBLISH_TOKEN: token }
  const request = (url, init) => worker.fetch(new Request(new URL(url, origin), init), env)
  const authorized = { Authorization: `Bearer ${token}` }
  const putMedia = (bytes = png, id = sha256(bytes)) =>
    request(`/v1/media/${id}`, { method: 'PUT', headers: authorized, body: bytes })
  const putSnapshot = (body, precondition = { 'If-None-Match': '*' }) =>
    request(snapshotUrl, { method: 'PUT', headers: { ...authorized, ...precondition }, body: JSON.stringify(body) })
  return { bucket, request, authorized, putMedia, putSnapshot }
}

test('shelf snapshot accepts real items and rejects malformed ones', () => {
  const items = [item(), item({ id: 'second', kind: 'movie', url: 'https://neodb.social/movie/second' })]
  const parsed = parseShelfSnapshot(snapshot(items))
  assert.ok(parsed)
  assert.deepEqual(parsed.items.map((entry) => entry.id), ['31AI7jJtZtITPpGyhw3iwn', 'second'])
  assert.deepEqual([...shelfMediaIds(parsed)], [cover])
  // 解析后重新序列化必须得到同一个修订号，否则 Worker 和发布脚本会各算一份。
  assert.equal(sha256(JSON.stringify(parsed.items)), parsed.revision)

  // 修订号由 Worker 在有异步摘要的地方核对，解析器本身只认结构。
  assert.ok(parseShelfSnapshot(snapshot(items, 'f'.repeat(64))))
  for (const broken of [
    item({ kind: 'podcast' }),
    item({ cover: 'not-a-digest' }),
    item({ url: 'http://neodb.social/book/1' }),
    item({ colors: { ...item().colors, bg: 'rgb(1,2,3)' } }),
    item({ status: 'reading' }),
    item({ date: '2026-13-01' }),
    item({ aspect: 0 }),
    item({ id: '../escape' }),
  ]) {
    assert.equal(parseShelfSnapshot(snapshot([broken])), null, JSON.stringify(broken).slice(0, 80))
  }
  assert.equal(parseShelfSnapshot(snapshot([item(), item()])), null, '重复 id 要拒绝')
  assert.equal(parseShelfSnapshot({ ...snapshot(items), complete: false }), null)
})

test('shelf worker publishes covers and switches snapshots under preconditions', async () => {
  const { request, authorized, putMedia, putSnapshot } = fixture()

  const first = snapshot([item()])
  assert.equal((await putSnapshot(first)).status, 422, '快照引用的封面必须先上传')
  assert.equal((await putMedia()).status, 200)
  assert.equal((await putSnapshot(snapshot([item()], 'f'.repeat(64)))).status, 422, '修订号必须和条目匹配')
  assert.equal((await putSnapshot(first)).status, 200)

  const fetched = await request(snapshotUrl)
  assert.equal(fetched.status, 200)
  assert.equal(fetched.headers.get('etag'), `"${first.revision}"`)
  assert.deepEqual((await fetched.json()).items.map((entry) => entry.cover), [cover])

  const media = await request(mediaUrl)
  assert.equal(media.status, 200)
  assert.equal(media.headers.get('content-type'), 'image/png')
  assert.equal(media.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), png)

  // 重复提交同一修订号是幂等的；用过期前置条件提交新内容必须被拒绝。
  assert.equal((await putSnapshot(first)).status, 200)
  const second = snapshot([item({ comment: '重读' })])
  assert.equal((await putSnapshot(second)).status, 412)
  assert.equal((await putSnapshot(second, { 'If-Match': `"${first.revision}"` })).status, 200)
  assert.equal((await request(snapshotUrl)).headers.get('etag'), `"${second.revision}"`)

  // 缺封面的快照不能上线。
  const orphan = item({ id: 'orphan', cover: sha256(Buffer.from('missing')) })
  assert.equal((await putSnapshot(snapshot([orphan]), { 'If-Match': `"${second.revision}"` })).status, 422)

  assert.equal((await request('/v1/snapshot', { method: 'PUT', body: '{}' })).status, 401)
  assert.equal((await request('/v1/media/unknown', { method: 'PUT', headers: authorized, body: png })).status, 404)
  assert.equal((await request(mediaUrl, { method: 'PUT', headers: authorized, body: Buffer.from('not an image') })).status, 422)
  assert.equal((await putMedia(Buffer.from('<html>') , sha256(Buffer.from('<html>')))).status, 422, '非图片封面要拒绝')
})

test('shelf digest resolves to the worker cover url', () => {
  assert.match(cover, SHELF_DIGEST)
  assert.equal(shelfCoverUrl(origin, cover), `${origin}${mediaUrl}`)
  assert.equal(shelfCoverUrl(`${origin}/`, cover), `${origin}${mediaUrl}`)
  assert.equal(shelfCoverType(png), 'image/png')
  assert.equal(shelfCoverType(Buffer.from('nope')), null)
})

test('the sync script publishes covers and skips unchanged snapshots', async (t) => {
  const http = await import('node:http')
  const fsp = await import('node:fs/promises')
  const os = await import('node:os')
  const path = await import('node:path')
  const { publishShelf } = await import('../scripts/sync-neodb-shelf.mjs')

  const bucket = memoryBucket()
  const env = { SHELF_BUCKET: bucket, SHELF_PUBLISH_TOKEN: token }
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const response = await worker.fetch(new Request(new URL(req.url ?? '/', origin), {
      method: req.method,
      headers: /** @type {Record<string, string>} */ (req.headers),
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    }), env)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port
  const imageDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'shelf-publish-'))
  t.after(async () => {
    server.close()
    await fsp.rm(imageDir, { recursive: true, force: true })
  })

  const id = '31AI7jJtZtITPpGyhw3iwn'
  await fsp.writeFile(path.join(imageDir, `${id}.jpg`), png)
  const payload = (comment) => ({
    syncedAt: '2026-12-05T08:09:00.866Z',
    source: 'neodb',
    items: [item({ comment })],
  })
  const config = { publishUrl: `http://127.0.0.1:${port}`, publishToken: token, imageDir }

  const first = await publishShelf(payload(''), config)
  assert.equal(first.published, true)
  assert.equal((await publishShelf(payload(''), config)).published, false, '内容未变时不应重复发布')
  assert.equal((await publishShelf(payload('重读一遍'), config)).published, true)

  const published = await fetch(`http://127.0.0.1:${port}${snapshotUrl}`).then((response) => response.json())
  assert.equal(published.items[0].comment, '重读一遍')
  assert.match(published.items[0].cover, SHELF_DIGEST)

  const media = await fetch(`http://127.0.0.1:${port}${mediaUrl}`)
  assert.equal(media.status, 200)
  assert.equal(media.headers.get('content-type'), 'image/png')
})
