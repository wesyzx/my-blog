import assert from 'node:assert/strict'
import test from 'node:test'
import { coverOf, firstAttachmentImage } from '../lib/post-cover.mjs'

const digest = 'b'.repeat(64)

test('正文第一张博文附件可以当封面', () => {
  const content = [
    '开头一段。',
    '![IMG_1.png](/posts/media/' + digest + ')',
    '![IMG_2.png](/posts/media/' + 'c'.repeat(64) + ')',
  ].join('\n\n')
  assert.equal(firstAttachmentImage(content), `/posts/media/${digest}`)
  assert.equal(coverOf({ cover: '', content }), `/posts/media/${digest}`)
})

test('跳过外链和非附件路径，只认 /posts/media/', () => {
  const content = '![x](https://example.com/a.png)\n\n![y](/obsidian/attachments/b.png)'
  assert.equal(firstAttachmentImage(content), '')
  assert.equal(coverOf({ content }), '')
})

test('已经设了封面就不动它', () => {
  const cover = `https://img.guanyan.me/webp/blog/obsidian/2026/10/x.webp`
  assert.equal(coverOf({ cover, content: `![a](/posts/media/${digest})` }), cover)
})

test('引用式图片不算，避免误判正文里的链接定义', () => {
  assert.equal(firstAttachmentImage('[ref]: /posts/media/' + digest), '')
  assert.equal(coverOf({}), '')
})
