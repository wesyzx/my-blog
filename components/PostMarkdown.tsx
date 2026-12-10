import { createElement, Fragment, type ReactNode } from 'react'
import type { Nodes } from 'mdast'
import MarkdownImage from '@/components/MarkdownImage'
import { parsePostMarkdown, safePostUrl } from '@/lib/post-markdown.mjs'
import { edgeMediaUrl } from '@/lib/media-route'

export default function PostMarkdown({ source }: { source: string }) {
  const { root, definitions } = parsePostMarkdown(source)

  function render(node: Nodes): ReactNode {
    const children = 'children' in node
      ? node.children.map((child, index) => <Fragment key={index}>{render(child)}</Fragment>)
      : undefined
    switch (node.type) {
      case 'root': return children
      case 'paragraph': return <p>{children}</p>
      case 'heading': return createElement(`h${node.depth}`, {}, children)
      case 'blockquote': return <blockquote>{children}</blockquote>
      case 'list': return node.ordered ? <ol start={node.start ?? undefined}>{children}</ol> : <ul>{children}</ul>
      case 'listItem': return <li>{children}</li>
      case 'emphasis': return <em>{children}</em>
      case 'strong': return <strong>{children}</strong>
      case 'code': return <pre><code>{node.value}{'\n'}</code></pre>
      case 'inlineCode': return <code>{node.value}</code>
      case 'thematicBreak': return <hr />
      case 'break': return <br />
      case 'image':
      case 'imageReference': {
        const target = node.type === 'image' ? node : definitions.get(node.identifier)
        const rawSrc = safePostUrl(target?.url ?? '', true)
        const postHash = rawSrc.match(/^\/posts\/media\/([a-f0-9]{64})$/)?.[1]
        const src = postHash ? (edgeMediaUrl('posts', postHash) || rawSrc) : rawSrc
        return src ? <MarkdownImage src={src} alt={node.alt ?? ''} title={target?.title ?? undefined} /> : node.alt
      }
      case 'link':
      case 'linkReference': {
        const target = node.type === 'link' ? node : definitions.get(node.identifier)
        const href = safePostUrl(target?.url ?? '')
        return href ? <a href={href} title={target?.title ?? undefined}>{children}</a> : children
      }
      case 'text':
      case 'html': return node.value
      default: return children
    }
  }

  return render(root)
}
