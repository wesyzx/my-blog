import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import test from 'node:test'
import YAML from 'yaml'
import { loadObsidianContent, copyPublishedAttachments } from '../lib/obsidian-content.mjs'
import { mergeManagedGallery, parseGalleryControl } from '../lib/gallery-control.mjs'
import { r2Sources } from '../lib/r2-media.mjs'

const require = createRequire(import.meta.url)
const model = require('../obsidian/blog-create/gallery-model.js')
const album = {
  id: 'c14efe32-96e6-4fcd-8b55-bee98ab3da77', title: '照片与视频',
  slug: 'family-film', date: '2026-10-31', published: true, category: '日常',
  images: [
    { src: 'https://img.guanyan.me/webp/blog/one.jpg', width: 1200, height: 800 },
    { kind: 'video', src: 'https://img.guanyan.me/webp/video/blog/one.mov',
      width: 1080, height: 1920, duration: 84, poster: 'https://img.guanyan.me/webp/blog/poster.webp', mimeType: 'video/quicktime' },
    { src: 'https://img.guanyan.me/webp/blog/two.jpg', width: 800, height: 1200 },
  ],
}

test('editable notes publish mixed media in body order and removing embeds never restores metadata or cover', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-management-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, 'gallery'))
  const file = path.join(root, 'gallery/family.md')
  const original = model.editableAlbumContent(album)
  assert.ok(original.includes('上传超过 15 天且无人引用'))
  await fs.writeFile(file, original)
  const read = async () => (await loadObsidianContent({ blogRoot: root, sections: ['gallery'] })).gallery[0]
  let item = await read()
  assert.equal(item.albumId, album.id)
  assert.deepEqual(item.images.map((media) => media.kind || 'image'), ['image', 'video', 'image'])
  assert.deepEqual(item.images[1], album.images[1])
  const removedPhoto = original.replace(/!\[照片 1\].*\n/, '')
  await fs.writeFile(file, removedPhoto)
  item = await read()
  assert.equal(item.images.length, 2)
  assert.equal(item.cover, album.images[2].src)
  const removedVideo = removedPhoto.replace(/<video.*<\/video>\n/, '')
  await fs.writeFile(file, removedVideo)
  assert.deepEqual((await read()).images.map((media) => media.src), [album.images[2].src])
  await fs.writeFile(file, removedVideo.replace(/!\[照片 3\].*\n/, ''))
  assert.deepEqual((await read()).images, [])
  assert.equal((await read()).cover, '')
})

test('claimed IDs suppress remote fallback for edited, unpublished and deleted albums while new phone uploads remain visible', () => {
  const control = parseGalleryControl(model.controlContent([album.id]))
  const remote = { ...album, albumId: album.id }
  const fresh = { ...remote, albumId: '736bcfe2-c9c9-4a9a-b313-fa9662fb6533', slug: 'fresh' }
  const edited = { ...remote, images: [album.images[1]], source: 'obsidian' }
  assert.deepEqual(mergeManagedGallery([edited], [remote, fresh], control).map((item) => item.slug), ['family-film', 'fresh'])
  assert.deepEqual(mergeManagedGallery([], [remote, fresh], control), [fresh])
  assert.throws(() => parseGalleryControl('---\ntype: blog-gallery-control\nversion: 1\nalbumIds: [broken]\n---\n'), /格式无效/)
})

test('native local video embeds resolve and export only the referenced video attachment', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-local-video-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, 'gallery'))
  await fs.mkdir(path.join(root, 'attachments'))
  await fs.writeFile(path.join(root, 'attachments/片段 one.mp4'), 'fixture video bytes')
  await fs.writeFile(path.join(root, 'attachments/private.mp4'), 'private')
  await fs.writeFile(path.join(root, 'gallery/local.md'), [
    '---', 'published: true', 'title: Local video', 'date: 2026-10-31', '---',
    '<video controls src="../attachments/片段%20one.mp4"></video>',
    '![[../attachments/片段 one.mp4]]',
  ].join('\n'))
  const { gallery } = await loadObsidianContent({ blogRoot: root, sections: ['gallery'] })
  assert.equal(gallery[0].images[0].kind, 'video')
  assert.equal(gallery[0].images[0].src, '/obsidian/attachments/%E7%89%87%E6%AE%B5%20one.mp4')
  const copied = await copyPublishedAttachments({ blogRoot: root, posts: gallery, destinationRoot: path.join(root, 'out') })
  assert.deepEqual(copied, ['attachments/片段 one.mp4'])
})

async function fakePlugin() {
  const source = await fs.readFile(process.env.BLOG_CREATE_TEST_BUNDLE || new URL('../obsidian/blog-create/main.js', import.meta.url), 'utf8')
  const sayTemplate = await fs.readFile(new URL('../obsidian/blog-create/templates/说说模板.md', import.meta.url), 'utf8')
  const modals = []
  const commands = new Map()
  const opened = []
  const MarkdownView = class {}
  const context = { module: { exports: {} }, console, URL, crypto, setInterval: () => 0, window: { setTimeout() {}, setInterval: () => 0 }, require: (id) => {
    if (id === 'obsidian') return { Modal: class {
      constructor(app) { this.app = app; modals.push(this) }
      open() {}
    }, Plugin: class {
      addRibbonIcon() {}
      addCommand(command) { commands.set(command.id, command) }
      registerInterval() {}
    }, MarkdownView, parseYaml: YAML.parse, normalizePath: (value) => value }
    if (id === './gallery-model' && !process.env.BLOG_CREATE_TEST_BUNDLE) return model
    if (id === '../../lib/r2-media.mjs') return { r2Sources }
    if (id === './templates/说说模板.md') return sayTemplate
    throw new Error(`Obsidian cannot load external module ${id}`)
  } }
  vm.runInNewContext(source, context)
  const plugin = new context.module.exports()
  const files = new Map([['Blog/gallery', { path: 'Blog/gallery', children: [] }]])
  let settings = { galleryToken: 'persisted-token' }
  const vault = {
    getAbstractFileByPath: (value) => files.get(value),
    getMarkdownFiles: () => [...files.values()].filter((file) => file.path.endsWith('.md')),
    read: async (file) => file.source,
    createFolder: async (value) => files.set(value, { path: value, children: [] }),
    create: async (value, content) => {
      const file = { path: value, source: content }
      files.set(value, file)
      files.get(path.posix.dirname(value)).children.push(file)
      return file
    },
    process: async (file, update) => { file.source = update(file.source) },
  }
  plugin.app = { vault, workspace: { getLeaf: () => ({ openFile: async (file) => opened.push(file.path) }) } }
  plugin.loadData = async () => settings
  plugin.saveData = async (value) => { settings = value }
  return { plugin, files, modals, commands, opened, settings: () => settings, remove: (file) => {
    files.delete(file.path)
    files.get('Blog/gallery').children = files.get('Blog/gallery').children.filter((item) => item !== file)
  } }
}

test('the Obsidian new-say command opens a unique unpublished draft on each invocation', async () => {
  const { plugin, files, commands, opened } = await fakePlugin()
  await plugin.onload()
  const command = commands.get('new-say')
  assert.equal(command.name, '新建说说')
  await command.callback()
  await command.callback()
  assert.equal(opened.length, 2)
  assert.notEqual(opened[0], opened[1])
  for (const name of opened) {
    const match = name.match(/^Blog\/say\/(\d{4}-\d{2}-\d{2})-([a-f0-9]{32})\.md$/)
    assert.ok(match)
    const [, frontmatter] = files.get(name).source.split('---')
    assert.deepEqual(YAML.parse(frontmatter), { id: match[2], title: '', date: match[1], published: false })
  }
})

test('Obsidian imports each album once, preserves local edits/deletions and refuses to recreate a lost registry', async () => {
  const f = await fakePlugin()
  await f.plugin.mirrorOnlineAlbums([{ ...album, published: false, images: [] }])
  assert.equal((await f.plugin.managedAlbums()).length, 0)
  assert.deepEqual(parseGalleryControl(f.files.get(model.CONTROL_PATH).source).albumIds, [])
  await f.plugin.mirrorOnlineAlbums([album])
  const [note] = [...f.files.values()].filter((file) => file.path.endsWith('.md') && file.path !== model.CONTROL_PATH)
  assert.ok(note.source.includes('<video controls'))
  assert.equal(f.settings().galleryToken, 'persisted-token')
  note.source = note.source.replace('照片与视频', '本地修改').replace(/<video.*<\/video>\n/, '')
  const edited = note.source
  await Promise.all([f.plugin.mirrorOnlineAlbums([album]), f.plugin.mirrorOnlineAlbums([album])])
  assert.equal(note.source, edited)
  assert.equal((await f.plugin.managedAlbums())[0].images.length, 2)
  note.source += '\n![[../attachments/本地片段.mp4]]\n'
  assert.equal((await f.plugin.managedAlbums())[0].images.at(-1).kind, 'video')
  const localFile = { path: 'Blog/attachments/本地片段.mp4' }
  f.plugin.app.metadataCache = { getFirstLinkpathDest: () => localFile }
  f.plugin.app.vault.getResourcePath = (file) => `app://local/${file.path}`
  assert.equal(f.plugin.mediaPreviewSource('../attachments/本地片段.mp4', note.path), 'app://local/Blog/attachments/本地片段.mp4')
  f.remove(note)
  await f.plugin.mirrorOnlineAlbums([album])
  assert.equal((await f.plugin.managedAlbums()).length, 0)
  f.remove(f.files.get(model.CONTROL_PATH))
  await assert.rejects(() => f.plugin.mirrorOnlineAlbums([album]), /记录已丢失/)
})

test('plugin cleanup requests use 15 days and protect draft and other note references', async () => {
  const f = await fakePlugin()
  const protectedSrc = 'https://img.guanyan.me/webp/blog/obsidian/draft.webp'
  const templateSrc = 'https://img.guanyan.me/webp/blog/obsidian/template.webp'
  f.files.set('Blog/posts/draft.md', {
    path: 'Blog/posts/draft.md',
    source: `---\npublished: false\n---\n![draft](<${protectedSrc}>)`,
  })
  f.files.set('Blog/templates/post.md', {
    path: 'Blog/templates/post.md', source: `![template](<${templateSrc}>)`,
  })
  f.files.set(model.CONTROL_PATH, { path: model.CONTROL_PATH, source: model.controlContent([album.id]) })
  f.plugin.openGalleryManager()
  const payload = await f.modals.at(-1).cleanupPayload()
  assert.equal(payload.graceDays, 15)
  assert.deepEqual(Array.from(payload.protectedSources), [protectedSrc])
  assert.deepEqual(Array.from(payload.managedAlbumIds), [album.id])
})
