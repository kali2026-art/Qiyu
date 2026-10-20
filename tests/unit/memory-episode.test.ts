import { describe, expect, it } from 'vitest'
import {
  EPISODE_INTERVAL_TURNS,
  EPISODE_INTERVAL_TURNS_LOW,
  EPISODE_SUMMARY_MAX_CHARS,
  episodeIntervalTurns,
  parseEpisodeOutput,
  pickEpisodesForInjection,
  shouldGenerateEpisode,
  windowEmotionIntensity
} from '../../src/main/memory/episode'
import type { MemoryEpisode, MemoryItem } from '../../src/shared/types'

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢喝咖啡',
    source: 'auto',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function episode(overrides: Partial<MemoryEpisode> = {}): MemoryEpisode {
  return {
    id: 'e1',
    summary: '一段情节',
    emotionalIntensity: 0.5,
    startTurn: 1,
    endTurn: 6,
    createdAt: 1,
    ...overrides
  }
}

describe('windowEmotionIntensity', () => {
  it('只统计窗口内带情绪强度的记忆并取平均', () => {
    const items = [
      item({ id: 'a', sourceTurnIndex: 3, emotionalIntensity: 0.8 }),
      item({ id: 'b', sourceTurnIndex: 5, emotionalIntensity: 0.4 }),
      item({ id: 'c', sourceTurnIndex: 1, emotionalIntensity: 1 }),
      item({ id: 'd', sourceTurnIndex: 6 })
    ]
    expect(windowEmotionIntensity(items, 2)).toBeCloseTo(0.6)
  })

  it('没有样本时按平稳处理', () => {
    expect(windowEmotionIntensity([item({ sourceTurnIndex: 9 })], 0)).toBe(0)
  })
})

describe('shouldGenerateEpisode', () => {
  it('情绪浓烈 6 轮一段，平稳 10 轮一段', () => {
    expect(episodeIntervalTurns(0.6)).toBe(EPISODE_INTERVAL_TURNS)
    expect(episodeIntervalTurns(0.2)).toBe(EPISODE_INTERVAL_TURNS_LOW)
    expect(shouldGenerateEpisode(6, 0, 0.6)).toBe(true)
    expect(shouldGenerateEpisode(6, 0, 0.2)).toBe(false)
    expect(shouldGenerateEpisode(10, 0, 0.2)).toBe(true)
  })

  it('尊重上次生成游标，0 轮不生成', () => {
    expect(shouldGenerateEpisode(12, 8, 0.9)).toBe(false)
    expect(shouldGenerateEpisode(14, 8, 0.9)).toBe(true)
    expect(shouldGenerateEpisode(0, undefined, 0.9)).toBe(false)
  })
})

describe('parseEpisodeOutput', () => {
  it('解析完整情节对象', () => {
    const draft = parseEpisodeOutput(
      '{"summary":"用户搬进了新家","emotion":0.7,"dominantEmotion":"开心","keywords":["搬家"]}'
    )
    expect(draft).toEqual({
      summary: '用户搬进了新家',
      emotionalIntensity: 0.7,
      dominantEmotion: '开心',
      keywords: ['搬家']
    })
  })

  it('兼容代码块与数组包装，缺省情绪为 0', () => {
    const fenced = parseEpisodeOutput('```json\n[{"summary":"聊了咖啡"}]\n```')
    expect(fenced?.summary).toBe('聊了咖啡')
    expect(fenced?.emotionalIntensity).toBe(0)
    expect(fenced?.dominantEmotion).toBeUndefined()
  })

  it('摘要超过 200 字时截断', () => {
    const long = Array.from({ length: 260 }, () => '字').join('')
    const draft = parseEpisodeOutput(JSON.stringify({ summary: long }))
    expect(draft).not.toBeNull()
    expect(Array.from(draft?.summary ?? '')).toHaveLength(
      EPISODE_SUMMARY_MAX_CHARS
    )
  })

  it('缺少摘要或格式错误时返回 null', () => {
    expect(parseEpisodeOutput('{"emotion":0.5}')).toBeNull()
    expect(parseEpisodeOutput('not json')).toBeNull()
    expect(parseEpisodeOutput('[]')).toBeNull()
  })
})

describe('pickEpisodesForInjection', () => {
  it('默认按时间倒序取最近 3 段', () => {
    const episodes = [1, 2, 3, 4].map((index) =>
      episode({ id: `e${index}`, summary: `第${index}段`, createdAt: index })
    )
    expect(pickEpisodesForInjection(episodes)).toEqual([
      '第4段',
      '第3段',
      '第2段'
    ])
  })

  it('命中当前话题关键词的旧情节优先', () => {
    const episodes = [
      episode({ id: 'new', summary: '最近在聊工作', createdAt: 10 }),
      episode({
        id: 'old',
        summary: '用户搬进了新家',
        keywords: ['搬家'],
        createdAt: 1
      })
    ]
    expect(
      pickEpisodesForInjection(episodes, { query: '搬家后还习惯吗' })[0]
    ).toBe('用户搬进了新家')
  })
})
