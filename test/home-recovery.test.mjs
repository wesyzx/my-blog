import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as jsx from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'

function loadModule(path, dependencies, globals = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } })
  const exports = {}
  new Function('exports', 'require', ...Object.keys(globals), outputText)(exports,
    id => id === 'react/jsx-runtime' ? jsx : dependencies[id], ...Object.values(globals))
  return exports
}

function component(name, dependencies, globals) {
  return loadModule(`components/${name}.tsx`, dependencies, globals).default
}

test('missing say hides partial totals and errors, then restores totals and distinguishes empty data', async () => {
  let say = null
  const warnings = []
  const page = component('HomePage', {
    '@/lib/home-reader': { homeReader: fn => fn },
    '@/lib/posts': { getAllPosts: async () => [] },
    '@/lib/say': { getSayData: async () => say, getSayOrigin: () => 'https://example.org', sayExcerpt: entry => entry.title },
    '@/lib/gallery': { getAllGalleryItemsWithStatus: async () => ({ ok: true, items: [] }) },
    '@/lib/shelf': { getShelfData: async () => ({ items: [] }), getShelfOrigin: () => null },
    '@/lib/workouts': { getWorkoutsData: async () => ({ ok: true, data: { activities: [] } }) },
    '@/lib/site-updates': loadModule('lib/site-updates.ts', { '@/lib/say': loadModule('lib/say-display.ts', {}) }),
    '@/lib/format': { itemDateKey: value => value },
    '@/components/HomeRecovery': { default: () => 'recovery-mounted' },
    '@/components/ArchiveHeatmap': { default: ({ updates }) => `total=${updates.length}` },
    'next/link': { default: 'a' },
  }, { console: { warn: message => warnings.push(JSON.parse(message)) } })
  async function render() {
    const content = (await page()).props.children
    return renderToStaticMarkup(await content.type(content.props))
  }
  const missing = await render()
  assert.match(missing, /recovery-mounted/)
  assert.doesNotMatch(missing, /total=|暂不可用|仅统计|说说|加载失败/)
  assert.equal(warnings[0].sayOk, false)
  say = { entries: [{ id: 'one', title: '恢复了', parts: [], date: new Date().toISOString().slice(0, 10) }] }
  const restored = await render()
  assert.match(restored, /total=1/)
  assert.match(restored, /恢复了/)
  assert.doesNotMatch(restored, /recovery-mounted/)
  say = { entries: [] }
  const empty = await render()
  assert.match(empty, /total=0/)
  assert.match(empty, /暂时还没有公开说说/)
  assert.equal(warnings.length, 1)
})

test('recovery waits for connectivity, limits refreshes across remounts and cleans up', () => {
  let timer, cleanup, calls = 0
  const navigator = { onLine: false }
  const window = Object.assign(new EventTarget(), { setTimeout(fn) { timer = fn }, clearTimeout() { timer = null } })
  const mount = component('HomeRecovery', {
    react: { useEffect(fn) { cleanup = fn() } },
    'next/navigation': { useRouter: () => ({ refresh() { calls++ } }) },
  }, { navigator, window })
  mount()
  timer()
  assert.equal(calls, 0)
  navigator.onLine = true
  window.dispatchEvent(new Event('online'))
  assert.equal(calls, 1)
  cleanup()
  mount()
  timer()
  assert.equal(calls, 1)
  cleanup()
  assert.equal(timer, null)
})
