import { useEffect, useRef } from 'react'
import { createChromeFlow } from '../flow'
import { getBgTheme, subscribeBgTheme } from '../utils/bgTheme'

/** Full-viewport flow gradient scene, rendered on the GPU. Purely decorative. */
export default function ChromeBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const flow = createChromeFlow(canvas, { scene: getBgTheme() })
    const unsubscribe = subscribeBgTheme(() => flow.setScene(getBgTheme()))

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
