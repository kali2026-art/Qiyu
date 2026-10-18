import type { PersonaInput } from '../../shared/types'
import { BUILTIN_PERSONAS } from './builtin'

export function validatePersonaInput(input: PersonaInput): PersonaInput {
  const name = input.name.trim()
  const description = (input.description ?? '').trim()
  const systemPrompt = input.systemPrompt.trim()

  if (name.length < 1 || name.length > 30) {
    throw new Error('人格名称需为 1–30 个字符')
  }
  if (description.length > 80) {
    throw new Error('人格描述不能超过 80 个字符')
  }
  if (systemPrompt.length < 1 || systemPrompt.length > 8000) {
    throw new Error('人格设定需为 1–8000 个字符')
  }

  return { id: input.id, name, description, systemPrompt }
}

export function isBuiltinPersonaId(id: string | null | undefined): boolean {
  return !!id && BUILTIN_PERSONAS.some((persona) => persona.id === id)
}

export function copyPersonaName(name: string): string {
  return `${name} 副本`.slice(0, 30)
}
