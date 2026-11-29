import { describe, expect, it } from 'vitest'
import type { Persona } from '../../src/shared/types'
import type { ConfigStore } from '../../src/main/storage/config'
import { resolvePersonaVoice } from '../../src/main/voice/profile'

function configWith(persona: Persona | null): ConfigStore {
  return { getPersona: () => persona } as unknown as ConfigStore
}

describe('resolvePersonaVoice', () => {
  it('人格不存在时回落到默认音色', () => {
    expect(resolvePersonaVoice(configWith(null), 'missing')).toEqual({
      voice: 'mimo_default',
      styleHint: ''
    })
  })

  it('人格未配置音色时回落到默认音色', () => {
    const persona: Persona = {
      id: 'p',
      name: 'P',
      description: '',
      systemPrompt: 'x',
      builtin: false
    }
    expect(resolvePersonaVoice(configWith(persona), 'p')).toEqual({
      voice: 'mimo_default',
      styleHint: ''
    })
  })

  it('返回人格的音色与风格提示', () => {
    const persona: Persona = {
      id: 'p',
      name: 'P',
      description: '',
      systemPrompt: 'x',
      builtin: false,
      voice: { voice: '茉莉', styleHint: '温柔一点' }
    }
    expect(resolvePersonaVoice(configWith(persona), 'p')).toEqual({
      voice: '茉莉',
      styleHint: '温柔一点'
    })
  })

  it('音色为空时保留风格提示并回落默认音色', () => {
    const persona: Persona = {
      id: 'p',
      name: 'P',
      description: '',
      systemPrompt: 'x',
      builtin: false,
      voice: { voice: '  ', styleHint: ' 轻快 ' }
    }
    expect(resolvePersonaVoice(configWith(persona), 'p')).toEqual({
      voice: 'mimo_default',
      styleHint: '轻快'
    })
  })

  it('去除音色两端的空白', () => {
    const persona: Persona = {
      id: 'p',
      name: 'P',
      description: '',
      systemPrompt: 'x',
      builtin: false,
      voice: { voice: '  苏打 ', styleHint: '' }
    }
    expect(resolvePersonaVoice(configWith(persona), 'p').voice).toBe('苏打')
  })
})
