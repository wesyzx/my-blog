import assert from 'node:assert/strict'
import test from 'node:test'
import { parseThumbPath, thumbKeyFromCover, thumbSourceUrl, thumbSources, thumbVariantUrl } from '../lib/thumbs.mjs'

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
    `https://img.215320.xyz/webp/${blogKey}`,
  )
  assert.equal(thumbSourceUrl('640/elsewhere/x.webp'), null)
})

test('从封面地址推 key', () => {
  assert.equal(thumbKeyFromCover(`/posts/media/${digest}`, 640), `640/posts/${digest}.webp`)
  assert.equal(thumbKeyFromCover(`/say/media/${digest}`, 640), `640/say/${digest}.webp`)
  assert.equal(thumbSourceUrl(`640/say/${digest}.webp`), `https://say.215320.xyz/v1/media/${digest}`)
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

test('封面 srcset 逐段编码，外部图继续用原方案', () => {
  assert.deepEqual(thumbSources(`/posts/media/${digest}`), {
    src: `/thumbs/640/posts/${digest}.webp`,
    srcSet: `/thumbs/640/posts/${digest}.webp 640w, /thumbs/1200/posts/${digest}.webp 1200w`,
  })

  const name = '中文 名.webp'
  const local = thumbSources(`https://img.guanyan.me/webp/blog/obsidian/2026/10/${name}`)
  assert.ok(local)
  assert.ok(local.src.endsWith(`/${encodeURIComponent(name)}`))

  assert.equal(thumbSources('https://example.com/cover.jpg'), null)
  assert.equal(thumbSources(''), null)
})

test('说说未预热时优先使用 Cloudflare WebP 变体', () => {
  assert.equal(
    thumbVariantUrl(`640/say/${digest}.webp`),
    `https://img.215320.xyz/cdn-cgi/image/width=640,format=webp,quality=78/https://say.215320.xyz/v1/media/${digest}`,
  )
  assert.equal(thumbVariantUrl(`1200/say/${digest}.webp`), `https://img.215320.xyz/cdn-cgi/image/width=1200,format=webp,quality=78/https://say.215320.xyz/v1/media/${digest}`)
})
