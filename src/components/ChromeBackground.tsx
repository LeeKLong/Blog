import { useEffect, useRef } from 'react'
import { CHROME_PALETTE, createChromeFlow } from '../flow'
import { COVER_PALETTES } from '../utils/coverPalettes'
import { getNowPlaying, subscribeNowPlaying } from '../utils/nowPlaying'

/** Full-viewport liquid-chrome gradient, rendered on the GPU. Purely decorative. */
export default function ChromeBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const flow = createChromeFlow(canvas)

    // Bleed the backdrop from the current track's cover art while it is playing;
    // fall back to the stock Chrome palette when paused or nothing is loaded.
    let currentMid = ''
    const syncPalette = () => {
      const { active, mid, playing } = getNowPlaying()
      const nextMid = active && playing ? mid : ''
      if (nextMid === currentMid) return
      currentMid = nextMid
      flow.setPalette(COVER_PALETTES[nextMid] ?? CHROME_PALETTE)
    }
    const unsubscribe = subscribeNowPlaying(syncPalette)
    syncPalette()

    return () => {
      unsubscribe()
      flow.dispose()
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        display: 'block',
        width: '100%',
        height: '100%',
      }}
    />
  )
}
