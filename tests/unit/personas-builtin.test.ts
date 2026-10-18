import { describe, expect, it } from 'vitest'
import { BUILTIN_PERSONAS } from '../../src/main/personas/builtin'

describe('BUILTIN_PERSONAS', () => {
  it('提供 5 个内置人格', () => {
    expect(BUILTIN_PERSONAS).toHaveLength(5)
  })

  it('id 唯一且全部以 builtin: 开头', () => {
    const ids = BUILTIN_PERSONAS.map((persona) => persona.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => id.startsWith('builtin:'))).toBe(true)
  })

  it('字段满足设计约束', () => {
    for (const persona of BUILTIN_PERSONAS) {
      expect(persona.builtin).toBe(true)
      expect(persona.name.length).toBeGreaterThanOrEqual(1)
      expect(persona.name.length).toBeLessThanOrEqual(30)
      expect(persona.description.length).toBeLessThanOrEqual(80)
      expect(persona.systemPrompt.length).toBeGreaterThanOrEqual(1)
      expect(persona.systemPrompt.length).toBeLessThanOrEqual(8000)
    }
  })
})
