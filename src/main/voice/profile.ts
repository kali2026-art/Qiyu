import type { PersonaVoice } from '../../shared/types'
import { FALLBACK_VOICE } from '../../shared/types'
import type { ConfigStore } from '../storage/config'

/** 人格音色只取决于该人格的 voice 字段，空值回落到默认音色 */
export function resolvePersonaVoice(
  config: ConfigStore,
  personaId: string | null
): PersonaVoice {
  const persona = config.getPersona(personaId)
  const voice = persona?.voice?.voice?.trim() || FALLBACK_VOICE
  const styleHint = persona?.voice?.styleHint?.trim() ?? ''
  return { voice, styleHint }
}
