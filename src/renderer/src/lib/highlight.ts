import type { Highlighter } from 'shiki'

export interface HighlightToken {
  content: string
  color?: string
}

const ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  sh: 'bash',
  shell: 'bash',
  py: 'python',
  yml: 'yaml',
  md: 'markdown',
  plaintext: '',
  text: ''
}

let highlighterPromise: Promise<Highlighter> | null = null
const loadedLanguages = new Set<string>()

async function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = import('shiki').then(({ createHighlighter }) =>
      createHighlighter({ themes: ['github-light'], langs: [] })
    )
  }
  return highlighterPromise
}

export async function highlightCode(
  code: string,
  language: string
): Promise<HighlightToken[][] | null> {
  // 测试环境跳过 Shiki，避免加载 wasm 与语言包
  if (import.meta.env.MODE === 'test') return null

  const lang = ALIASES[language] ?? language
  if (!lang) return null

  try {
    const highlighter = await getHighlighter()

    if (!loadedLanguages.has(lang)) {
      // shiki 的语言参数是字符串字面量联合类型，这里按字符串传入
      await highlighter.loadLanguage(
        lang as unknown as Parameters<Highlighter['loadLanguage']>[0]
      )
      loadedLanguages.add(lang)
    }

    type TokenizeOptions = NonNullable<Parameters<Highlighter['codeToTokensBase']>[1]>

    const lines = highlighter.codeToTokensBase(code, {
      lang: lang as TokenizeOptions['lang'],
      theme: 'github-light'
    })

    return lines.map((line) => line.map((token) => ({ content: token.content, color: token.color })))
  } catch {
    return null
  }
}
