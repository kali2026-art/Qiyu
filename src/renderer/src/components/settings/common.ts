export interface Feedback {
  ok: boolean
  message: string
}

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

export function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(IPC_PREFIX, '')
}

export const FIELD_CLASS = 'glass-sunken w-full rounded-lg px-3 py-1.5 text-sm outline-none'

export const SECONDARY_BUTTON_CLASS =
  'glass-field interactive rounded-lg px-3 py-1.5 text-sm text-ink-secondary hover:text-ink disabled:opacity-50'

export const PRIMARY_BUTTON_CLASS =
  'interactive rounded-lg bg-[linear-gradient(142deg,#d1845b,#a8573a)] px-4 py-1.5 text-sm text-[#fff8f3] shadow-[5px_5px_13px_rgba(168,110,80,0.45),-3px_-3px_10px_rgba(255,255,255,0.72),inset_0_1px_0_rgba(255,255,255,0.25)] hover:brightness-105'
