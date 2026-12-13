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
  const ribbons = new Map()
  const opened = []
  const notices = []
  const editorActions = []
  const workspaceEvents = new Map()
  const fileInputs = []
  const document = {
    createElement(type) {
      assert.equal(type, 'input')
      const listeners = new Map()
      const input = {
        files: [], style: {},
        addEventListener(name, callback) { listeners.set(name, callback) },
        remove() { input.removed = true },
        click() { input.clicked = true },
        dispatch(name) { listeners.get(name)?.() },
      }
      fileInputs.push(input)
      return input
    },
    body: { appendChild(input) { input.appended = true } },
  }
  class MarkdownView {
    file = null
    editor = {
      getValue: () => '',
      getCursor: () => ({ line: 0, ch: 0 }),
      replaceRange: () => {},
      lastLine: () => 6,
      setCursor: (line, column) => editorActions.push([line, column]),
      focus: () => editorActions.push(['focus', modals.at(-1).closed]),
    }
  }
  class FixtureDate extends Date {
    constructor() { super(2026, 11, 2, 12) }
  }
  class Setting {
    settingEl = { addClass() {} }
    constructor(contentEl) { this.contentEl = contentEl }
    setName(name) { this.name = name; return this }
    addText(configure) {
      const field = { inputEl: { focus() {} }, setPlaceholder() {}, onChange(change) { this.change = change } }
      configure(field)
      this.contentEl.fields.set(this.name, field)
      return this
    }
    addTextArea(configure) { return this.addText(configure) }
    addButton(configure) {
      const button = {
        setButtonText(label) { this.label = label; return this },
        setCta() { return this },
        onClick(click) { this.click = click },
      }
      configure(button)
      this.contentEl.buttons.set(button.label, button)
      return this
    }
  }
  const context = { module: { exports: {} }, console, URL, crypto, Date: FixtureDate, document, setInterval: () => 0, window: { setTimeout() {}, setInterval: () => 0 }, require: (id) => {
    if (id === 'obsidian') return { Modal: class {
      constructor(app) {
        this.app = app
        this.contentEl = { createEl() {}, fields: new Map(), buttons: new Map(),
          addEventListener(type, callback) { this[type] = callback },
        }
        modals.push(this)
      }
      open() { if (this.config) this.onOpen() }
      close() { this.closed = true }
    }, Plugin: class {
      addRibbonIcon(_icon, label, callback) { ribbons.set(label, callback) }
      addCommand(command) { commands.set(command.id, command) }
      registerInterval() {}
      registerEvent() {}
    }, MarkdownView, Setting, Notice: class {
      constructor(message) { notices.push(message) }
    }, parseYaml: YAML.parse, normalizePath: (value) => value }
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
      assert.ok(!files.has(value), 'vault.create must receive a free path')
      const file = { path: value, basename: path.posix.basename(value, '.md'), source: content }
      files.set(value, file)
      files.get(path.posix.dirname(value)).children.push(file)
      return file
    },
    process: async (file, update) => { file.source = update(file.source) },
  }
  const activeView = new MarkdownView()
  plugin.app = { vault, workspace: {
    on: (name, callback) => { workspaceEvents.set(name, callback); return { name } },
    getActiveViewOfType: () => activeView,
    getLeaf: () => ({
      view: activeView,
      openFile: async (file, options) => opened.push({ path: file.path, options }),
    }),
  } }
  plugin.loadData = async () => settings
  plugin.saveData = async (value) => { settings = value }
  return { plugin, files, modals, commands, ribbons, opened, notices, editorActions, workspaceEvents, fileInputs, settings: () => settings, remove: (file) => {
    files.delete(file.path)
    files.get('Blog/gallery').children = files.get('Blog/gallery').children.filter((item) => item !== file)
  } }
}

test('the say command and ribbon open the title modal and create distinct dated drafts', async () => {
  const { plugin, files, modals, commands, ribbons, opened, notices, editorActions, fileInputs } = await fakePlugin()
  await plugin.onload()
  const command = commands.get('new-say')
  assert.equal(command.name, '新建说说')
  const insertImage = commands.get('insert-say-image')
  assert.equal(insertImage.name, '插入说说图片')
  const pickerView = { file: { path: 'Blog/say/2026-12-02 草稿.md' }, editor: {
    getValue: () => '', getCursor: () => ({ line: 0, ch: 0 }),
  } }
  insertImage.editorCallback(pickerView.editor, pickerView)
  assert.equal(fileInputs.at(-1).accept, 'image/*')
  assert.equal(fileInputs.at(-1).multiple, true)
  assert.equal(fileInputs.at(-1).clicked, true)
  fileInputs.at(-1).dispatch('cancel')
  assert.equal(fileInputs.at(-1).removed, true)
  commands.get('new-posts').callback()
  const postModal = modals.at(-1)
  await postModal.submit()
  assert.equal(notices.at(-1), '请先填写标题')
  assert.equal(opened.length, 0)
  assert.ok(!postModal.closed)
  assert.ok(!postModal.contentEl.fields.has('正文（选填）'))
  command.callback()
  const firstModal = modals.at(-1)
  assert.equal(firstModal.config.folder, 'say')
  firstModal.contentEl.fields.get('标题（选填）').change('  冬日随记  ')
  firstModal.contentEl.fields.get('正文（选填）').change('另存正文')
  await firstModal.contentEl.buttons.get('创建').click()
  assert.equal(firstModal.closed, true)
  const original = files.get('Blog/say/2026-12-02 冬日随记.md').source
  assert.ok(original.endsWith('\n另存正文\n'))
  const legacy = 'Blog/say/2026-12-02-419ca81545cf12de128857fd0c34e52d.md'
  files.set(legacy, { path: legacy, source: '既有笔记' })

  for (const launch of [ribbons.get('新建说说'), command.callback]) {
    launch()
    const modal = modals.at(-1)
    modal.title = '冬日随记'
    await modal.submit()
  }
  assert.deepEqual(opened.map(({ path: name }) => name), [
    'Blog/say/2026-12-02 冬日随记.md',
    'Blog/say/2026-12-02 冬日随记 2.md',
    'Blog/say/2026-12-02 冬日随记 3.md',
  ])
  assert.equal(files.get(opened[0].path).source, original)
  assert.equal(files.get(legacy).source, '既有笔记')
  const ids = new Set()
  for (const { path: name, options } of opened) {
    assert.equal(options.active, true)
    assert.equal(options.state.mode, 'source')
    const [, frontmatter] = files.get(name).source.split('---')
    const data = YAML.parse(frontmatter)
    assert.match(data.id, /^[a-f0-9]{32}$/)
    assert.deepEqual(data, { id: data.id, title: '冬日随记', date: '2026-12-02', published: false })
    assert.ok(!name.includes(data.id))
    ids.add(data.id)
  }
  assert.equal(ids.size, 3)
  assert.deepEqual(editorActions, [[6, 0], ['focus', true], [6, 0], ['focus', true], [6, 0], ['focus', true]])
})

test('say uses a short first paragraph for an untitled draft and opens blank and image-only drafts for editing', async () => {
  const { plugin, files, modals, commands, opened } = await fakePlugin()
  await plugin.onload()
  const launch = commands.get('new-say').callback
  const firstParagraph = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十'
  const prose = `%%私密备注%%\n![[封面.jpg]]\n\n${firstParagraph}\n\n后面的段落不进文件名。`
  const images = '![[照片.png|400]]\n\n![另一张](<../attachments/第二张.png>)'
  for (const body of [prose, '', images]) {
    launch()
    const modal = modals.at(-1)
    modal.contentEl.fields.get('正文（选填）').change(body)
    modal.contentEl.keydown({
      key: 'Enter', target: modal.bodyInput,
      preventDefault: () => assert.fail('Enter in the multiline field must insert a newline'),
    })
    assert.ok(!modal.submitting)
    await modal.contentEl.buttons.get('创建').click()
  }
  assert.deepEqual(opened.map(({ path: name }) => name), [
    'Blog/say/2026-12-02 一二三四五六七八九十一二三四五六七八九十一二三四.md',
    'Blog/say/2026-12-02 图片说说.md',
    'Blog/say/2026-12-02 图片说说 2.md',
  ])
  for (const [index, { path: name, options }] of opened.entries()) {
    const [, frontmatter, body] = files.get(name).source.split('---')
    const data = YAML.parse(frontmatter)
    assert.deepEqual(data, { id: data.id, title: '', date: '2026-12-02', published: false })
    assert.match(data.id, /^[a-f0-9]{32}$/)
    assert.equal(body.trim(), [prose, '', images][index])
    assert.equal(options.state.mode, 'source')
  }
})

test('say cleans filename punctuation and round-trips literal YAML and replacement characters in the title', async () => {
  const { plugin, files, modals, commands, opened } = await fakePlugin()
  await plugin.onload()
  commands.get('new-say').callback()
  const modal = modals.at(-1)
  modal.title = '天气: "晴"/道路\\记录 #1 $& $$ $\'\npublished: true'
  await modal.submit()
  const name = 'Blog/say/2026-12-02 天气- -晴--道路-记录 -1 $& $$ $\' published- true.md'
  assert.equal(opened[0].path, name)
  const [, frontmatter] = files.get(name).source.split('---')
  const data = YAML.parse(frontmatter)
  assert.equal(data.title, modal.title)
  assert.equal(data.published, false)
  assert.equal(data.date, '2026-12-02')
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
