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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6">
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
          className="max-h-[85vh] max-w-[85vw] rounded-lg object-contain"
        />
        <button
          ref={closeRef}
          type="button"
          aria-label="关闭图片"
          onClick={onClose}
          className="absolute right-2 top-2 rounded-md bg-black/60 px-2 py-1 text-xs text-white"
        >
          关闭
        </button>
      </div>
    </div>
  )
}
