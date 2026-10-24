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
    <div className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-[rgba(58,45,34,0.62)] p-6 backdrop-blur-[14px]">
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
          className="animate-pop-in max-h-[85vh] max-w-[85vw] rounded-[24px] object-contain shadow-[0_50px_90px_-40px_rgba(0,0,0,0.7)]"
        />
        <button
          ref={closeRef}
          type="button"
          aria-label="关闭图片"
          onClick={onClose}
          className="interactive absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-[14px] bg-white/15 text-base leading-none text-white backdrop-blur-sm hover:bg-white/25"
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
    </div>
  )
}
