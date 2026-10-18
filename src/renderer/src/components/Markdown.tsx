import { useEffect, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { highlightCode, type HighlightToken } from '../lib/highlight'

function childText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(childText).join('')
  return ''
}

interface CodeElementProps {
  className?: string
  children?: ReactNode
}

function asCodeProps(node: ReactNode): CodeElementProps | null {
  if (!node || typeof node !== 'object' || !('props' in node)) return null
  return (node as { props: CodeElementProps }).props
}

function CodeBlock({ children }: ComponentPropsWithoutRef<'pre'>): JSX.Element {
  const [copied, setCopied] = useState(false)
  const [lines, setLines] = useState<HighlightToken[][] | null>(null)

  const codeProps = asCodeProps(Array.isArray(children) ? children[0] : children)
  const className = codeProps?.className ?? ''
  const language = /language-([\w+#.-]+)/.exec(className)?.[1] ?? ''
  const source = childText(codeProps?.children ?? children).replace(/\n$/, '')

  useEffect(() => {
    let cancelled = false
    setLines(null)

    if (language) {
      void highlightCode(source, language).then((result) => {
        if (!cancelled) setLines(result)
      })
    }

    return () => {
      cancelled = true
    }
  }, [language, source])

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(source)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="my-3 overflow-hidden rounded-md border border-line bg-code">
      <div className="flex items-center justify-between border-b border-line px-3 py-1 text-xs text-ink-tertiary">
        <span className="mono">{language || 'text'}</span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label="复制代码"
          className="hover:text-ink"
        >
          {copied ? '已复制' : '复制'}
        </button>
      </div>

      <pre className="mono overflow-x-auto px-3 py-2 text-[13px] leading-6">
        <code className="whitespace-pre">
          {lines
            ? lines.map((line, lineIndex) => (
                <span key={lineIndex} className="block">
                  {line.map((token, tokenIndex) => (
                    <span
                      key={tokenIndex}
                      style={token.color ? { color: token.color } : undefined}
                    >
                      {token.content}
                    </span>
                  ))}
                </span>
              ))
            : source}
        </code>
      </pre>
    </div>
  )
}

export interface MarkdownProps {
  content: string
}

export default function Markdown({ content }: MarkdownProps): JSX.Element {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: CodeBlock,
          a: ({ children, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer">
              {children}
            </a>
          )
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
