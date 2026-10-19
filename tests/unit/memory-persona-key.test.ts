import { describe, expect, it } from 'vitest'
import { PERSONA_KEY_NONE, personaKeyOf } from '../../src/main/memory/persona-key'

describe('personaKeyOf', () => {
  it('空人格使用保留名', () => {
    expect(personaKeyOf(null)).toBe(PERSONA_KEY_NONE)
    expect(PERSONA_KEY_NONE).toBe('__none__')
  })

  it('保留安全字符', () => {
    expect(personaKeyOf('builtin-coder')).toBe('builtin-coder')
    expect(personaKeyOf('abc123')).toBe('abc123')
  })

  it('转义下划线', () => {
    expect(personaKeyOf('a_b')).toBe('a__b')
  })

  it('转义冒号等非安全字符', () => {
    expect(personaKeyOf('builtin:coder')).toBe('builtin_3a_coder')
  })

  it('非 ASCII 字符按 UTF-8 字节连写', () => {
    expect(personaKeyOf('人')).toBe('_e4baba_')
  })

  it('结果不含 Windows 非法字符', () => {
    const key = personaKeyOf('a:b/c\\d*e?f"g<h>i|j')
    expect(key).not.toMatch(/[:/\\*?"<>|]/)
  })
})
