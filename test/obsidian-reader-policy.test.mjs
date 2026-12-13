import assert from 'node:assert/strict'
import test from 'node:test'
import { localAttachmentTargets, publishSection, readOnlyFetch, resolveAttachment, safeBlogPath } from '../ops/obsidian-publisher/read-policy.mjs'

test('remote transport rejects every database write and credentials cannot follow redirects', async () => {
  const calls = []
  const counts = { reads: 0, blocked: 0 }
  const fetch = readOnlyFetch('https://sync.example/notes', counts, async (url, options) => {
    calls.push({ url, options })
    return new Response('{}')
  })
  for (const [method, suffix] of [['PUT', '/x'], ['POST', '/_bulk_docs'], ['DELETE', '/x'], ['POST', '/_security']]) {
    await assert.rejects(fetch(`https://sync.example/notes${suffix}`, { method }), /blocked/)
  }
  await assert.rejects(fetch('https://other.example/notes'), /blocked/)
  await assert.rejects(fetch('https://sync.example/notes-other'), /blocked/)
  await fetch('https://sync.example/notes/x', { method: 'GET' })
  await fetch('https://sync.example/notes/_all_docs', { method: 'POST', body: '{"keys":[]}' })
  assert.equal(calls.length, 2)
  assert.ok(calls.every(({ options }) => options.redirect === 'error'))
  assert.deepEqual(counts, { reads: 2, blocked: 6 })
})

test('only normalized Blog paths and attachments within its attachment directory are eligible', () => {
  for (const value of ['私人/a.md', '../Blog/a.md', 'Blog/../secret.md', 'Blog/a/../secret.md', 'Blog\\a.md']) {
    assert.equal(safeBlogPath(value), null)
  }
  assert.equal(safeBlogPath('Blog/posts/文章.md'), 'Blog/posts/文章.md')
  const metadata = new Map([['Blog/attachments/图片 1.jpg', {}], ['私人/password.txt', {}], ['Blog/posts/private.md', {}]])
  assert.equal(resolveAttachment('../attachments/图片 1.jpg', 'Blog/posts/test.md', metadata), 'Blog/attachments/图片 1.jpg')
  assert.throws(() => resolveAttachment('../../私人/password.txt', 'Blog/posts/test.md', metadata), /outside/)
  assert.throws(() => resolveAttachment('private.md', 'Blog/posts/test.md', metadata), /outside/)
})

test('collects Unicode, spaced and encoded attachment paths from published content', () => {
  assert.deepEqual(localAttachmentTargets([
    '![[../attachments/图片 1.jpg|200]]',
    '![a](<../attachments/图片 1.jpg>)',
    '![b](../attachments/another%20one.png)',
    '![c](../attachments/100% image.jpg)',
    '![c](https://example/photo.jpg)',
  ].join('\n'), { cover: 'attachments/cover.jpg' }), [
    '../attachments/图片 1.jpg', '../attachments/another one.png',
    '../attachments/100% image.jpg', 'attachments/cover.jpg',
  ])
})

test('only three direct publication directories are eligible and image-list attachments are collected', () => {
  for (const section of ['posts', 'gallery']) assert.equal(publishSection(`Blog/${section}/same.md`), section)
  assert.equal(publishSection('Blog/food/legacy.md'), null)
  for (const file of ['Blog/templates/food.md', 'Blog/private.md', 'Blog/gallery/nested/private.md', 'Private/food/a.md']) {
    assert.equal(publishSection(file), null)
  }
  assert.deepEqual(localAttachmentTargets('', { images: [
    '../attachments/图.jpg', { src: 'attachments/another.jpg', width: 10, height: 20 }, 'https://example.com/image.jpg',
  ] }), ['../attachments/图.jpg', 'attachments/another.jpg'])
  assert.deepEqual(localAttachmentTargets('', { cover: 'attachments/photo%20one.jpg' }), ['attachments/photo one.jpg'])
  assert.throws(() => localAttachmentTargets('', { images: 'secret' }), /Invalid image list/)
})
