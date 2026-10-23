import { useEffect, useRef } from 'react'

export interface ImageLightboxProps {
  src: string
  alt: string
  onClose: () => void
}

export default function ImageLightbox({
  src,
  alt,
  onClose
}: ImageLightboxProps): JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  return (
    <div className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-black/60 p-6 backdrop-blur-md">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="查看图片"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }}
        className="relative max-h-full max-w-full"
      >
        <img
          src={src}
          alt={alt}
          className="animate-pop-in max-h-[85vh] max-w-[85vw] rounded-2xl object-contain ring-1 ring-white/25 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.65)]"
        />
        <button
          ref={closeRef}
          type="button"
          aria-label="关闭图片"
          onClick={onClose}
          className="glass-strong interactive absolute right-2 top-2 rounded-full px-3 py-1 text-xs text-white"
        >
          关闭
        </button>
      </div>
    </div>
  )
}
