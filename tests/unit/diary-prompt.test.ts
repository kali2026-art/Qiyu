import { describe, expect, it } from 'vitest'
import { AppError } from '../../src/main/errors'
import { buildDiaryMessages, parseDiaryOutput } from '../../src/main/diary/prompt'
import { DIARY_LIMITS, type Persona } from '../../src/shared/types'

const persona: Persona = {
  id: 'builtin:coder',
  name: '编程搭子',
  description: '',
  systemPrompt: '你是一个耐心的编程伙伴。',
  builtin: true
}

describe('buildDiaryMessages', () => {
  it('把人格设定、名字、日期与摘要写进提示词', () => {
    const messages = buildDiaryMessages({
      persona,
      date: '2026-10-20',
      digest: '09:05 用户：今天有点累'
    })

    expect(messages).toHaveLength(2)
    expect(messages[0].role).toBe('system')
    expect(messages[0].content).toContain('你是一个耐心的编程伙伴。')
    expect(messages[0].content).toContain('你的名字是「编程搭子」')
    expect(messages[0].content).toContain('只输出 JSON')
    expect(messages[1].role).toBe('user')
    expect(messages[1].content).toContain('日期：2026-10-20')
    expect(messages[1].content).toContain('09:05 用户：今天有点累')
  })

  it('没有人格时使用默认观察者设定与助手称呼', () => {
    const messages = buildDiaryMessages({
      persona: null,
      date: '2026-10-20',
      digest: '摘要'
    })

    expect(messages[0].content).toContain('你是一个善于观察')
    expect(messages[0].content).toContain('你的名字是「助手」')
  })
})

describe('parseDiaryOutput', () => {
  it('解析合法 JSON', () => {
    const result = parseDiaryOutput(
      JSON.stringify({
        title: '有点累的一天',
        content: '今天聊了很多。',
        mood: '疲惫',
        keywords: ['工作', '休息']
      })
    )

    expect(result).toEqual({
      title: '有点累的一天',
      content: '今天聊了很多。',
      mood: '疲惫',
      keywords: ['工作', '休息']
    })
  })

  it('去掉 JSON 代码围栏', () => {
    const result = parseDiaryOutput(
      '```json\n{"title":"标题","content":"正文"}\n```'
    )

    expect(result).toEqual({ title: '标题', content: '正文' })
  })

  it('忽略 JSON 前后的说明文字', () => {
    const result = parseDiaryOutput(
      '好的，这是日记：\n{"title":"标题","content":"正文"}\n希望你喜欢。'
    )

    expect(result).toMatchObject({ title: '标题', content: '正文' })
  })

  it('JSON 不合法时把纯文本回退为首行标题、其余正文', () => {
    const result = parseDiaryOutput('## 今天的标题\n第一段。\n第二段。')

    expect(result).toEqual({ title: '今天的标题', content: '第一段。\n第二段。' })
  })

  it('单行纯文本没有标题，只保留正文', () => {
    const result = parseDiaryOutput('只有一段正文。')

    expect(result).toEqual({ title: '', content: '只有一段正文。' })
  })

  it('正文为空时抛出服务端错误', () => {
    let error: unknown = null
    try {
      parseDiaryOutput('   ')
    } catch (caught) {
      error = caught
    }

    expect(error).toBeInstanceOf(AppError)
    expect(error).toMatchObject({ code: 'server', message: '日记生成失败' })
  })

  it('按上限裁剪标题、正文与心情', () => {
    const result = parseDiaryOutput(
      JSON.stringify({
        title: '标'.repeat(DIARY_LIMITS.title + 5),
        content: '文'.repeat(DIARY_LIMITS.content + 5),
        mood: '心'.repeat(DIARY_LIMITS.mood + 5)
      })
    )

    expect(Array.from(result.title)).toHaveLength(DIARY_LIMITS.title)
    expect(Array.from(result.content)).toHaveLength(DIARY_LIMITS.content)
    expect(Array.from(result.mood ?? '')).toHaveLength(DIARY_LIMITS.mood)
  })

  it('关键词去重、去空、逐条裁剪并限制数量', () => {
    const result = parseDiaryOutput(
      JSON.stringify({
        title: '标题',
        content: '正文',
        keywords: [
          ' 工作 ',
          '工作',
          '',
          '关'.repeat(DIARY_LIMITS.keyword + 2),
          'a',
          'b',
          'c',
          'd',
          'e'
        ]
      })
    )

    expect(result.keywords).toHaveLength(DIARY_LIMITS.keywords)
    expect(result.keywords?.[0]).toBe('工作')
    expect(Array.from(result.keywords?.[1] ?? '')).toHaveLength(DIARY_LIMITS.keyword)
    expect(result.keywords).not.toContain('')
  })

  it('空心情与空关键词不写入结果', () => {
    const result = parseDiaryOutput(
      JSON.stringify({ title: '标题', content: '正文', mood: '  ', keywords: [] })
    )

    expect(result.mood).toBeUndefined()
    expect(result.keywords).toBeUndefined()
  })
})
