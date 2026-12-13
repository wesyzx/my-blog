import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SAY_ATTACHMENT_FOLDER,
  attachmentPath,
  imageFilesFromEvent,
  isSayNotePath,
  safeAttachmentName,
} from '../obsidian/blog-create/gallery-model.js'

test('say image archive accepts only direct Blog/say notes', () => {
  assert.equal(isSayNotePath('Blog/say/2026-12-13 图片.md'), true)
  for (const path of ['Blog/posts/post.md', 'Blog/say/nested/image.md', 'Blog/say/image.canvas', '../Blog/say/image.md']) {
    assert.equal(isSayNotePath(path), false)
  }
})

test('say image archive uses a vault-local folder and safe stable names', () => {
  assert.equal(SAY_ATTACHMENT_FOLDER, '附件/附件-Blog/say')
  assert.equal(attachmentPath('照片 1.png'), '附件/附件-Blog/say/照片 1.png')
  assert.equal(safeAttachmentName(' ../照片:1?.png ', 'image/png'), '-照片-1-.png')
  assert.equal(safeAttachmentName('', 'image/jpeg'), 'image.jpg')
})

test('paste and drop handlers only expose image files', () => {
  const image = { type: 'image/png', name: 'photo.png' }
  const text = { type: 'text/plain', name: 'notes.txt' }
  assert.deepEqual(imageFilesFromEvent({ clipboardData: { files: [image] } }), [image])
  assert.deepEqual(imageFilesFromEvent({ clipboardData: { files: [image, text] } }), [])
  assert.deepEqual(imageFilesFromEvent({ dataTransfer: { files: [text] } }), [])
})
