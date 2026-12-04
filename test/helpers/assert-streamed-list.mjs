import assert from 'node:assert/strict'

export async function assertStreamedList({ url, title, loading, content, release }) {
  const controller = new AbortController()
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/140.0 Safari/537.36' },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2_500)]),
    })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control'), /no-store/)
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let html = ''
    while (!html.includes(loading)) {
      const { value, done } = await reader.read()
      assert.equal(done, false, 'expected the loading state before releasing the Worker')
      html += value
    }
    assert.ok(html.includes(`<h1 class="page-title">${title}</h1>`))
    assert.ok(!html.includes(content))
    release()
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      html += chunk.value
    }
    assert.ok(html.includes(content), 'expected the published content in the stream')
    return html
  } finally {
    release()
    controller.abort()
  }
}
