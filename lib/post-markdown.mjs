import { fromMarkdown } from 'mdast-util-from-markdown'
import { toMarkdown } from 'mdast-util-to-markdown'
import { micromark } from 'micromark'

/** @param {import('mdast').Nodes} node @param {(node: import('mdast').Nodes) => void} visit */
export function walkMarkdown(node, visit) {
  visit(node)
  if ('children' in node) for (const child of node.children) walkMarkdown(child, visit)
}

/** @param {string} url @param {boolean} [image] */
export function safePostUrl(url, image = false) {
  if (!url || /[\\\u0000-\u0020\u007f]/u.test(url) || url.startsWith('//')) return ''
  if (url.startsWith('/') || (!image && url.startsWith('#'))) return url
  if (!/^https?:\/\//i.test(url) && (image || !/^mailto:/i.test(url))) return ''
  try {
    const parsed = new URL(url)
    return parsed.username || parsed.password ? '' : parsed.href
  } catch {
    return ''
  }
}

/**
 * Resolve CommonMark reference links with the same first-definition rule as
 * inline rendering. Give callers only URLs that occur in the visible body.
 * @param {string} source
 */
export function parsePostMarkdown(source) {
  const root = fromMarkdown(source)
  /** @type {Map<string, import('mdast').Definition>} */
  const definitions = new Map()
  walkMarkdown(root, (node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node)
  })
  return { root, definitions }
}

/** @param {string} source @param {string} base */
export function postMarkdownHtml(source, base) {
  const { root } = parsePostMarkdown(source)
  walkMarkdown(root, (node) => {
    if (node.type !== 'image' && node.type !== 'link' && node.type !== 'definition') return
    const url = safePostUrl(node.url, node.type === 'image')
    node.url = url ? new URL(url, base).href : ''
  })
  return micromark(toMarkdown(root))
}
