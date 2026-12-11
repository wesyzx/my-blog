import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const source = fs.readFileSync(new URL('../edge-functions/kv-content/[[default]].js', import.meta.url), 'utf8')
test('EdgeOne KV proxy is independent and bounded', () => {
  assert.match(source, /MY_BLOG_KV/)
  assert.match(source, /waitUntil/)
  assert.match(source, /byteLength/)
  assert.match(source, /kv\.get\(key\)/)
  assert.match(source, /kv\.put\(key, stored\)/)
})
test('all SSR readers retain optional proxy and existing fallback', () => {
  for (const file of ['posts.ts', 'say.ts', 'workouts.ts', 'shelf.ts']) {
    const text = fs.readFileSync(new URL(`../lib/${file}`, import.meta.url), 'utf8')
    assert.match(text, /fetchEdgeKVProxy/)
    assert.match(text, /fetchUpstream/)
  }
})
