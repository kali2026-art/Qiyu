const CJK = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/

export function charCost(ch: string): number {
  return CJK.test(ch) ? 1 : 0.25
}

export function estimateTokens(text: string): number {
  if (!text) return 0
  let total = 0
  for (const ch of text) total += charCost(ch)
  return Math.ceil(total)
}

export function truncateToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return ''
  let used = 0
  let result = ''
  for (const ch of text) {
    const cost = charCost(ch)
    if (used + cost > maxTokens) break
    used += cost
    result += ch
  }
  return result
}
