import { describe, expect, it } from 'vitest'
import { SseParser } from '../../src/main/chat/sse'

function collect(): { events: string[]; parser: SseParser } {
  const events: string[] = []
  return { events, parser: new SseParser((data) => events.push(data)) }
}

describe('SseParser', () => {
  it('解析单个完整事件', () => {
    const { events, parser } = collect()

    parser.push('data: {"choices":[{"delta":{"content":"你"}}]}\n\n')

    expect(events).toEqual(['{"choices":[{"delta":{"content":"你"}}]}'])
  })

  it('跨块拼接被切断的事件', () => {
    const { events, parser } = collect()

    parser.push('data: {"cho')
    parser.push('ices":[]}\n\n')

    expect(events).toEqual(['{"choices":[]}'])
  })

  it('一次推送包含多个事件', () => {
    const { events, parser } = collect()

    parser.push('data: a\n\ndata: b\n\n')

    expect(events).toEqual(['a', 'b'])
  })

  it('合并多行 data 字段', () => {
    const { events, parser } = collect()

    parser.push('data: line1\ndata: line2\n\n')

    expect(events).toEqual(['line1\nline2'])
  })

  it('兼容 CRLF 换行', () => {
    const { events, parser } = collect()

    parser.push('data: hello\r\n\r\n')

    expect(events).toEqual(['hello'])
  })

  it('忽略注释与 event/id 字段', () => {
    const { events, parser } = collect()

    parser.push(': keep-alive\nevent: message\nid: 3\ndata: payload\n\n')

    expect(events).toEqual(['payload'])
  })

  it('保留 [DONE] 原样交给上层判断', () => {
    const { events, parser } = collect()

    parser.push('data: [DONE]\n\n')

    expect(events).toEqual(['[DONE]'])
  })

  it('end 冲刷没有以空行结尾的尾事件', () => {
    const { events, parser } = collect()

    parser.push('data: tail')
    expect(events).toEqual([])

    parser.end()

    expect(events).toEqual(['tail'])
  })
})
