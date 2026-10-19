import { Buffer } from 'node:buffer'

export const PERSONA_KEY_NONE = '__none__'

const SAFE_CHAR = /^[A-Za-z0-9-]$/

export function personaKeyOf(personaId: string | null): string {
  if (!personaId) return PERSONA_KEY_NONE
  let key = ''
  for (const char of personaId) {
    if (char === '_') {
      key += '__'
    } else if (SAFE_CHAR.test(char)) {
      key += char
    } else {
      key += `_${Buffer.from(char, 'utf8').toString('hex')}_`
    }
  }
  return key
}
