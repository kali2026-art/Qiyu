export interface Feedback {
  ok: boolean
  message: string
}

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

export function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(IPC_PREFIX, '')
}

export const FIELD_CLASS =
  'w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent'

export const SECONDARY_BUTTON_CLASS =
  'rounded-md border border-line-strong px-3 py-1.5 text-sm text-ink-secondary hover:text-ink disabled:opacity-50'

export const PRIMARY_BUTTON_CLASS =
  'rounded-md bg-accent px-4 py-1.5 text-sm text-white hover:opacity-90'
