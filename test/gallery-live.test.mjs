import assert from 'node:assert/strict'
import test from 'node:test'
import { liveGallery } from '../lib/gallery-live.mjs'
import { albumRevision } from '../lib/publication-revision.mjs'

const albumId = 'a0000000-1111-2222-3333-444444444444'
const tombstoneId = 'b0000000-1111-2222-3333-444444444444'
const media = { kind: 'image', src: 'https://img.215320.xyz/webp/blog/obsidian/2026/12/photo.webp', width: 800, height: 600, order: 0 }
const remote = { id: albumId, slug: 'new-album', aliases: ['old-link', 'local-alias'], title: '新相册', date: '2026-12-03', images: [media] }
const local = { albumId: 'local', slug: 'local', aliases: ['local-alias'], date: '2026-12-01' }

test('live albums preserve edits, tombstones, aliases and the Worker revision', async () => {
  const deleted = { ...remote, id: tombstoneId, slug: 'withdrawn' }
  const blocked = { ...remote, id: 'c0000000-1111-2222-3333-444444444444', slug: 'local-alias' }
  const items = await liveGallery([local], [tombstoneId], { version: 1, albums: [remote, deleted, blocked] })
  assert.deepEqual(items.map((item) => item.slug), ['new-album', 'local'])
  assert.deepEqual(items[0].aliases, ['old-link'])
  assert.equal(items[0].publicationRevision, await albumRevision(remote))
  assert.deepEqual(await liveGallery([local], [tombstoneId], { albums: [deleted] }), [local])
})

test('malformed manifests and third-party media never enter the gallery', async () => {
  const foreign = { ...remote, images: [{ ...media, src: 'https://example.org/photo.webp' }] }
  assert.deepEqual(await liveGallery([local], [], { albums: [foreign] }), [local])
  await assert.rejects(liveGallery([local], [], { version: 2, albums: [remote] }), /Invalid gallery manifest/)
})
