import assert from 'node:assert/strict'
import test from 'node:test'
import edge from '../edge-functions/edge/[[default]].js'

const origin = 'https://guanyan.me'
const post = (slug, body = '正文') => ({
  slug, title: `标题 ${slug}`, date: '2026-12-06', category: '未分类', tags: ['测试'],
  excerpt: '摘要', cover: '', published: true, content: body, media: [],
})
const snapshot = {
  version: 1,
  complete: true,
  revision: 'a'.repeat(64),
  entries: [post('第一篇'), post('second-post', '# 二级标题\n\n正文内容')],
}

function memoryKV() {
  const store = new Map()
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null
    },
    async put(key, value) {
      store.set(key, value)
    },
    async delete(key) {
      store.delete(key)
    },
  }
}

function stubFetch(t, handler) {
  const original = globalThis.fetch
  globalThis.fetch = handler
  t.after(() => { globalThis.fetch = original })
}

function request(path, init = {}) {
  return new Request(new URL(path, origin), init)
}

async function call(t, { path, method = 'GET', body, env = {}, headers = {} } = {}) {
  const pending = []
  const context = {
    request: request(path, { method, body, headers }),
    env,
    waitUntil: (promise) => { pending.push(promise) },
  }
  const response = await edge(context)
  await Promise.all(pending)
  return response
}

function upstream(t) {
  return stubFetch(t, async (url) => {
    assert.equal(String(url), 'https://posts.215320.xyz/v1/snapshot')
    return new Response(JSON.stringify(snapshot), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
  })
}

test('冷启动把快照拆进 KV，再用 KV 拼回老契约', async (t) => {
  upstream(t)
  const kv = memoryKV()
  const env = { POSTS_KV: kv }

  const first = await call(t, { path: '/edge/posts/v1/snapshot', env })
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('X-Edge-Posts'), 'kv-cold')
  assert.deepEqual(await first.json(), snapshot)

  assert.ok(kv.store.has('posts/index'))
  assert.ok(kv.store.has('posts/post/第一篇'))
  assert.ok(kv.store.has('posts/post/second-post'))

  // 第二次不再回源：把 fetch 换成直接失败，仍然要能响应。
  globalThis.fetch = async () => { throw new Error('should not fetch') }
  const second = await call(t, { path: '/edge/posts/v1/snapshot', env })
  assert.equal(second.headers.get('X-Edge-Posts'), 'kv-stitched')
  assert.equal(second.headers.get('X-Edge-Posts-Count'), '2')
  assert.deepEqual(await second.json(), snapshot)
})

test('索引只带元数据，单篇带正文', async (t) => {
  upstream(t)
  const env = { POSTS_KV: memoryKV() }

  const index = await (await call(t, { path: '/edge/posts/v1/index', env })).json()
  assert.equal(index.entries.length, 2)
  assert.equal(index.entries[0].slug, '第一篇')
  assert.equal('content' in index.entries[0], false)

  const single = await (await call(t, { path: '/edge/posts/v1/post/second-post', env })).json()
  assert.equal(single.slug, 'second-post')
  assert.equal(single.content, '# 二级标题\n\n正文内容')
})

test('不存在的单篇返回 404，非法 slug 返回 400', async (t) => {
  upstream(t)
  const env = { POSTS_KV: memoryKV() }

  const missing = await call(t, { path: '/edge/posts/v1/post/nope', env })
  assert.equal(missing.status, 404)
  assert.equal((await missing.json()).error, 'post not found')

  const invalid = await call(t, { path: '/edge/posts/v1/post/bad%23slug', env })
  assert.equal(invalid.status, 400)
})

test('KV 未绑定时退回代理老接口', async (t) => {
  stubFetch(t, async (url) => {
    assert.equal(String(url), 'https://posts.215320.xyz/v1/snapshot')
    return new Response(JSON.stringify(snapshot), { status: 200 })
  })
  const response = await call(t, { path: '/edge/posts/v1/snapshot', env: {} })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), snapshot)
})

test('发布写入要 token，逐篇落 KV 后可读', async (t) => {
  const env = { POSTS_KV: memoryKV(), EDGE_POSTS_TOKEN: 'test-token' }
  const headers = { Authorization: 'Bearer test-token' }

  const denied = await call(t, {
    path: '/edge/posts/admin/post/new-post', method: 'PUT', env,
    body: JSON.stringify(post('new-post')), headers: { Authorization: 'Bearer wrong' },
  })
  assert.equal(denied.status, 401)

  const written = await call(t, {
    path: '/edge/posts/admin/post/new-post', method: 'PUT', env,
    body: JSON.stringify(post('new-post')), headers,
  })
  assert.equal(written.status, 200)

  const read = await call(t, { path: '/edge/posts/v1/post/new-post', env })
  assert.equal(read.headers.get('X-Edge-Posts'), 'kv')
  assert.equal((await read.json()).slug, 'new-post')

  const removed = await call(t, { path: '/edge/posts/admin/post/new-post', method: 'DELETE', env, headers })
  assert.equal(removed.status, 200)
  assert.equal(env.POSTS_KV.store.has('posts/post/new-post'), false)
})

test('超过 1 MB 的单篇直接 413', async (t) => {
  const env = { POSTS_KV: memoryKV(), EDGE_POSTS_TOKEN: 'test-token' }
  const response = await call(t, {
    path: '/edge/posts/admin/post/huge', method: 'PUT', env,
    body: JSON.stringify(post('huge', 'x'.repeat(1024 * 1024))),
    headers: { Authorization: 'Bearer test-token' },
  })
  assert.equal(response.status, 413)
})
