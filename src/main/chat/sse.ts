export class SseParser {
  private buffer = ''

  constructor(private readonly onEvent: (data: string) => void) {}

  push(chunk: string): void {
    this.buffer = (this.buffer + chunk).replace(/\r\n/g, '\n')
    let index = this.buffer.indexOf('\n\n')
    while (index !== -1) {
      const raw = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 2)
      this.dispatch(raw)
      index = this.buffer.indexOf('\n\n')
    }
  }

  end(): void {
    const rest = this.buffer.trim()
    this.buffer = ''
    if (rest) this.dispatch(rest)
  }

  private dispatch(raw: string): void {
    const dataLines: string[] = []
    for (const line of raw.split('\n')) {
      if (!line.startsWith('data:')) continue
      let value = line.slice('data:'.length)
      if (value.startsWith(' ')) value = value.slice(1)
      dataLines.push(value)
    }
    if (dataLines.length > 0) this.onEvent(dataLines.join('\n'))
  }
}
