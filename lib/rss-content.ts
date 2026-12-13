/** 摘要长度上限（按字符计） */
const SUMMARY_LIMIT = 180

export const UNCACHED_XML = 'no-store, max-age=0'

export function publicXmlCacheControl(request: Request) {
  return request.headers.get('host') === 'guanyan.me'
    ? 'public, max-age=0, s-maxage=60, must-revalidate'
    : UNCACHED_XML
}

export function cdata(value: string) {
  return value.replace(/]]>/g, ']]]]><![CDATA[>')
}

export function xml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

/**
 * 去掉 Markdown 标记，得到可直接阅读的纯文本。
 * 用于在没有手写摘要时，从正文里兜底生成摘要。
 */
function plainText(markdown: string) {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/`{1,3}([^`]*)`{1,3}/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function summarize(title: string, excerpt: string, content: string) {
  const handWritten = plainText(excerpt)
  if (handWritten) return handWritten

  const body = plainText(content)
  if (!body) return title
  return body.length > SUMMARY_LIMIT ? `${body.slice(0, SUMMARY_LIMIT)}…` : body
}
