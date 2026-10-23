export interface Feedback {
  ok: boolean
  message: string
}

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

export function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(IPC_PREFIX, '')
}

export const FIELD_CLASS = 'glass-field w-full rounded-lg px-3 py-1.5 text-sm outline-none'

export const SECONDARY_BUTTON_CLASS =
  'glass-field interactive rounded-lg px-3 py-1.5 text-sm text-ink-secondary hover:text-ink disabled:opacity-50'

export const PRIMARY_BUTTON_CLASS =
  'interactive rounded-lg bg-accent px-4 py-1.5 text-sm text-white shadow-[0_10px_22px_-12px_rgba(164,85,58,0.85)] hover:brightness-105'
