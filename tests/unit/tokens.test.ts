import { describe, expect, it } from 'vitest'
import { estimateTokens, truncateToTokens } from '../../src/shared/tokens'

describe('estimateTokens', () => {
  it('按 CJK 1 字符 1 token、其余 4 字符 1 token 估算', () => {
    expect(estimateTokens('你好')).toBe(2)
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('你好abcd')).toBe(3)
  })

  it('空文本为 0', () => {
    expect(estimateTokens('')).toBe(0)
  })
})

describe('truncateToTokens', () => {
  it('在预算内截断且不超过预算', () => {
    expect(truncateToTokens('一二三四五', 3)).toBe('一二三')
    expect(truncateToTokens('abcdefgh', 1)).toBe('abcd')
  })

  it('未超预算时原样返回', () => {
    expect(truncateToTokens('你好', 10)).toBe('你好')
  })
})
