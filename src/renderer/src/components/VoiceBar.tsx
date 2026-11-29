import { useEffect, useRef, useState } from 'react'

/** 同一时刻只允许一条语音在播 */
let activeStop: (() => void) | null = null

export interface VoiceBarProps {
  src?: string
  duration?: number
  pending?: boolean
}

export default function VoiceBar({
  src,
  duration = 0,
  pending = false
}: VoiceBarProps): JSX.Element {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    setPlaying(false)
    return () => {
      audioRef.current?.pause()
    }
  }, [src])

  if (pending || !src) {
    return (
      <span
        aria-live="polite"
        className="mt-1 inline-flex h-9 items-center rounded-full bg-accent-soft px-4 text-xs text-ink-tertiary"
      >
        语音生成中…
      </span>
    )
  }

  const seconds = Math.max(1, Math.round(duration))
  const width = Math.min(220, 96 + duration * 6)

  const stop = (): void => {
    audioRef.current?.pause()
    setPlaying(false)
    if (activeStop === stop) activeStop = null
  }

  const toggle = (): void => {
    if (playing) {
      stop()
      return
    }

    const audio = audioRef.current
    if (!audio) return

    // 切换播放时先停掉上一条
    activeStop?.()
    activeStop = stop
    audio.currentTime = 0
    void audio.play().then(
      () => setPlaying(true),
      () => {
        setPlaying(false)
        if (activeStop === stop) activeStop = null
      }
    )
  }

  return (
    <>
      <audio
        ref={audioRef}
        src={src}
        preload="auto"
        hidden
        onEnded={stop}
        onPause={() => setPlaying(false)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? `暂停语音，时长 ${seconds} 秒` : `播放语音，时长 ${seconds} 秒`}
        style={{ width }}
        className="interactive mt-1 flex h-9 items-center gap-2.5 rounded-full bg-accent-soft px-3.5 text-xs text-ink hover:bg-accent-soft/70"
      >
        <span aria-hidden="true" className="w-3 text-[11px] leading-none">
          {playing ? '❚❚' : '▶'}
        </span>
        <span aria-hidden="true" className={playing ? 'voice-bar voice-bar--playing' : 'voice-bar'}>
          <i />
          <i />
          <i />
        </span>
        <span className="tabular-nums text-ink-secondary">{seconds}″</span>
      </button>
    </>
  )
}
