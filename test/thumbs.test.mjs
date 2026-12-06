import assert from 'node:assert/strict'
import test from 'node:test'
import { parseThumbPath, thumbKeyFromCover, thumbSourceUrl } from '../lib/thumbs.mjs'

const digest = 'a'.repeat(64)
const blogKey = ['blog', 'obsidian', '2026', '10', 'x.webp'].join('/')

test('解析宽度 + key，拒绝不支持的宽度和路径穿越', () => {
  assert.deepEqual(parseThumbPath(['640', 'posts', `${digest}.webp`]), {
    width: 640,
    key: `640/posts/${digest}.webp`,
  })
  assert.deepEqual(parseThumbPath(['1200', ...blogKey.split('/')]), {
    width: 1200,
    key: `1200/${blogKey}`,
  })

  assert.equal(parseThumbPath(['750', 'posts', `${digest}.webp`]), null)
  assert.equal(parseThumbPath(['640', '..', 'x.webp']), null)
  assert.equal(parseThumbPath(['640', 'posts', 'x.png']), null)
  assert.equal(parseThumbPath(['640']), null)
  assert.equal(parseThumbPath(null), null)
})

test('回源地址：博文附件回 R2，相册图回 img worker', () => {
  assert.equal(thumbSourceUrl(`640/posts/${digest}.webp`), `https://posts.215320.xyz/v1/media/${digest}`)
  assert.equal(
    thumbSourceUrl(`640/${blogKey}`),
    `https://img.guanyan.me/webp/${blogKey}`,
  )
  assert.equal(thumbSourceUrl('640/elsewhere/x.webp'), null)
})

test('从封面地址推 key', () => {
  assert.equal(thumbKeyFromCover(`/posts/media/${digest}`, 640), `640/posts/${digest}.webp`)
  assert.equal(
    thumbKeyFromCover(`https://img.guanyan.me/webp/v2/full/3840/auto/${blogKey}`, 1200),
    `1200/${blogKey}`,
  )
  assert.equal(
    thumbKeyFromCover(`https://img.guanyan.me/${blogKey}`, 640),
    `640/${blogKey}`,
  )
  assert.equal(thumbKeyFromCover('https://example.com/cover.jpg', 640), null)
  assert.equal(thumbKeyFromCover(`/posts/media/${digest}`, 750), null)
  assert.equal(thumbKeyFromCover('', 640), null)
})
