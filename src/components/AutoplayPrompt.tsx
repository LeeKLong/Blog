import { useEffect, useRef, useState } from 'react'
import { hasAutoplayChoice, setAutoplay } from '../utils/autoplay'

/** First-visit consent dialog: ask before playing music on its own. */
export default function AutoplayPrompt() {
  const [open, setOpen] = useState(() => !hasAutoplayChoice())
  const allowRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    allowRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAutoplay(false)
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  if (!open) return null

  const answer = (allow: boolean) => {
    setAutoplay(allow)
    setOpen(false)
  }

  return (
    <div className="autoplay-overlay">
      <section
        className="autoplay-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="autoplay-title"
        aria-describedby="autoplay-desc"
      >
        <h2 id="autoplay-title" className="autoplay-title">
          要自动播放音乐吗？
        </h2>
        <p id="autoplay-desc" className="autoplay-desc">
          允许后进入网站就会自动播放歌单里的音乐，随时可以在右上角「关于」里更改。
        </p>
        <div className="autoplay-actions">
          <button
            type="button"
            className="autoplay-btn autoplay-btn-ghost"
            onClick={() => answer(false)}
          >
            先不播放
          </button>
          <button
            type="button"
            ref={allowRef}
            className="autoplay-btn autoplay-btn-primary"
            onClick={() => answer(true)}
          >
            允许播放
          </button>
        </div>
      </section>
    </div>
  )
}
