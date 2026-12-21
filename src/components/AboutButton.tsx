import { useEffect, useRef, useState } from 'react'

/** Top-right "about" button that reveals where the artwork and fonts come from. */
export default function AboutButton() {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className="about-dock fixed top-5 right-5 z-30">
      <button
        type="button"
        className="liquid-glass about-button"
        aria-label="关于"
        title="关于"
        aria-expanded={open}
        aria-controls="about-panel"
        onClick={() => setOpen((v) => !v)}
      >
        <i className="ri-information-line" aria-hidden="true" />
      </button>

      {open && (
        <section id="about-panel" className="liquid-glass about-panel" aria-label="关于">
          <h2 className="about-title">关于</h2>
          <p className="about-text">
            背景是 WebGL 实时渲染的 Chrome 液态金属渐变，场景来自{' '}
            <a
              className="about-link"
              href="https://gradientshub.com/gradient-generator/"
              target="_blank"
              rel="noreferrer noopener"
            >
              GradientsHub
            </a>
            ，着色器改编自{' '}
            <a
              className="about-link"
              href="https://github.com/kubai087/glasswork"
              target="_blank"
              rel="noreferrer noopener"
            >
              kubai087/glasswork
            </a>
            （MIT）。
          </p>
          <p className="about-text">
            字体：Cormorant Garamond、站酷小薇体（via fonts.loli.net）。
            <br />
            图标：Remix Icon、Simple Icons、Arcticons。
          </p>
        </section>
      )}
    </div>
  )
}
