export function voiceUrl(file: string): string {
  return `media://voice/${encodeURIComponent(file)}`
}
