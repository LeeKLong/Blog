import { useEffect, useRef } from 'react'
import { getStage, subscribeStage } from '../utils/stage'

const TITLE = 'LeeKLong'
const FONT_STACK =
  '"Cormorant Garamond", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif'
const FONT_WEIGHT = 600
const MAX_PARTICLES = 6000

// Particle physics, in CSS pixels and seconds.
const SPRING = 40
const DAMPING = 9.4
const REPEL_RADIUS = 72
const REPEL_FORCE = 1600

interface Particle {
  /** Resting position on the glyph. */
  hx: number
  hy: number
  x: number
  y: number
  vx: number
  vy: number
  size: number
}

interface Point {
  x: number
  y: number
}

/**
 * Serif word mark drawn entirely out of particles. Hovering (or tapping) blows
 * the dust away from the cursor; it springs back together when left alone.
 */
export default function HeroTitle() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvasEl = canvasRef.current
    if (!canvasEl) return
    const context2d = canvasEl.getContext('2d')
    if (!context2d) return
    const canvas: HTMLCanvasElement = canvasEl
    const ctx: CanvasRenderingContext2D = context2d

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

    let particles: Particle[] = []
    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = 1
    let bounds = { left: 0, right: 0, top: 0, bottom: 0 }
    let raf = 0
    let last = 0
    let disposed = false
    let fadeStart = 0
    let fadeDuration = 0
    let resizeTimer: number | undefined
    /** Active finger while dragging across the word mark. */
    let touchId: number | null = null

    const pointer = { x: -9999, y: -9999, hovering: false, touch: false }

    /** Rasterise the word and return its opaque sample points. */
    function sampleText(font: string, fontSize: number, step: number): Point[] {
      const probe = document.createElement('canvas').getContext('2d')
      if (!probe) return []
      probe.font = font
      const textWidth = probe.measureText(TITLE).width
      const pad = Math.ceil(fontSize * 0.35)
      const boxW = Math.ceil(textWidth + pad * 2)
      const boxH = Math.ceil(fontSize * 1.6 + pad * 2)
      const boxX = Math.round((width - boxW) / 2)
      const boxY = Math.round((height - boxH) / 2)

      const off = document.createElement('canvas')
      off.width = Math.max(1, Math.ceil(boxW * dpr))
      off.height = Math.max(1, Math.ceil(boxH * dpr))
      const octx = off.getContext('2d', { willReadFrequently: true })
      if (!octx) return []

      octx.scale(dpr, dpr)
      octx.translate(-boxX, -boxY)
      octx.font = font
      octx.textAlign = 'center'
      octx.textBaseline = 'middle'
      octx.fillStyle = '#fff'
      octx.fillText(TITLE, width / 2, height / 2)

      const data = octx.getImageData(0, 0, off.width, off.height).data
      const points: Point[] = []
      for (let y = 0; y < off.height; y += step) {
        for (let x = 0; x < off.width; x += step) {
          if (data[(y * off.width + x) * 4 + 3] > 96) {
            points.push({ x: boxX + (x + 0.5) / dpr, y: boxY + (y + 0.5) / dpr })
          }
        }
      }
      return points
    }

    function buildParticles(assemble: boolean) {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))

      const probe = document.createElement('canvas').getContext('2d')
      if (!probe) return
      probe.font = `${FONT_WEIGHT} 100px ${FONT_STACK}`
      const unitWidth = probe.measureText(TITLE).width || 1
      // Fit the word to about two thirds of the viewport width.
      const fontSize = Math.min((width * 0.66 * 100) / unitWidth, height * 0.34, 260)
      const font = `${FONT_WEIGHT} ${fontSize}px ${FONT_STACK}`

      let step = Math.max(2, Math.round(2.4 * dpr))
      let points = sampleText(font, fontSize, step)
      while (points.length > MAX_PARTICLES && step < 16) {
        step += 1
        points = sampleText(font, fontSize, step)
      }

      if (points.length) {
        bounds = {
          left: Math.min(...points.map((p) => p.x)),
          right: Math.max(...points.map((p) => p.x)),
          top: Math.min(...points.map((p) => p.y)),
          bottom: Math.max(...points.map((p) => p.y)),
        }
      }

      const scatter = assemble && !reducedMotion.matches
      particles = points.map((p) => {
        let ox = 0
        let oy = 0
        if (scatter) {
          const angle = Math.random() * Math.PI * 2
          const radius = 50 + Math.random() ** 1.6 * 300
          ox = Math.cos(angle) * radius
          oy = Math.sin(angle) * radius * 0.55
        }
        return {
          hx: p.x,
          hy: p.y,
          x: p.x + ox,
          y: p.y + oy,
          vx: 0,
          vy: 0,
          size: 0.9 + Math.random() * 1.1,
        }
      })

      fadeDuration = scatter ? 650 : 0
      fadeStart = performance.now()
      wake()
    }

    /** Soft nudge away from a point: dust drifts off the cursor, never explodes. */
    function burst(px: number, py: number) {
      const reach = 150
      for (const p of particles) {
        const dx = p.x - px
        const dy = p.y - py
        const d = Math.hypot(dx, dy)
        if (d > reach) continue
        let nx = dx / (d || 1)
        let ny = dy / (d || 1)
        if (d < 0.5) {
          const angle = Math.random() * Math.PI * 2
          nx = Math.cos(angle)
          ny = Math.sin(angle)
        }
        const falloff = (1 - d / reach) ** 1.6
        const speed = falloff * (150 + Math.random() * 210)
        p.vx += nx * speed + (Math.random() - 0.5) * 50
        p.vy += ny * speed + (Math.random() - 0.5) * 50
      }
      wake()
    }

    function draw(now: number) {
      const t = fadeDuration ? Math.min(1, (now - fadeStart) / fadeDuration) : 1
      const fade = t * t * (3 - 2 * t)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = '#ffffff'
      ctx.globalAlpha = 0.92 * fade
      for (const p of particles) {
        const s = p.size
        ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s)
      }
      ctx.globalAlpha = 1
    }

    function step(now: number) {
      raf = 0
      if (disposed) return
      const dt = Math.min(Math.max((now - last) / 1000, 0.001), 0.032)
      last = now

      let moving = false
      const { hovering, x: px, y: py, touch } = pointer
      // Wider ring under a finger, which hides the dust directly beneath it.
      const radius = touch ? REPEL_RADIUS * 1.45 : REPEL_RADIUS
      const reachSq = radius * radius

      for (const p of particles) {
        let ax = (p.hx - p.x) * SPRING - p.vx * DAMPING
        let ay = (p.hy - p.y) * SPRING - p.vy * DAMPING

        if (hovering) {
          const dx = p.x - px
          const dy = p.y - py
          const d2 = dx * dx + dy * dy
          if (d2 < reachSq) {
            const d = Math.sqrt(d2) || 1
            const f = 1 - d / radius
            const force = f * f * REPEL_FORCE
            ax += (dx / d) * force
            ay += (dy / d) * force
          }
        }

        p.vx += ax * dt
        p.vy += ay * dt
        p.x += p.vx * dt
        p.y += p.vy * dt

        if (!moving) {
          const ex = p.x - p.hx
          const ey = p.y - p.hy
          if (p.vx * p.vx + p.vy * p.vy > 0.004 || ex * ex + ey * ey > 0.01) moving = true
        }
      }

      draw(now)
      if (fadeDuration && now - fadeStart < fadeDuration) moving = true
      if (moving || hovering) raf = requestAnimationFrame(step)
    }

    function wake() {
      if (disposed || raf) return
      last = performance.now()
      raf = requestAnimationFrame(step)
    }

    function insideText(x: number, y: number) {
      const pad = 24
      return (
        x >= bounds.left - pad &&
        x <= bounds.right + pad &&
        y >= bounds.top - pad &&
        y <= bounds.bottom + pad
      )
    }

    function onPointerMove(e: PointerEvent) {
      if (getStage() !== 'title') return
      if (e.pointerType === 'touch') {
        if (touchId !== e.pointerId) return
        const wasHovering = pointer.hovering
        pointer.x = e.clientX
        pointer.y = e.clientY
        pointer.hovering = insideText(pointer.x, pointer.y)
        if (pointer.hovering && !wasHovering) burst(pointer.x, pointer.y)
        if (pointer.hovering || wasHovering) wake()
        return
      }
      const wasHovering = pointer.hovering
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.hovering = insideText(pointer.x, pointer.y)
      if (pointer.hovering && !wasHovering) burst(pointer.x, pointer.y)
      else if (pointer.hovering) wake()
    }

    function onPointerDown(e: PointerEvent) {
      if (getStage() !== 'title') return
      const x = e.clientX
      const y = e.clientY
      if (!insideText(x, y)) return
      pointer.x = x
      pointer.y = y
      if (e.pointerType === 'touch') {
        // No hover on touch: the finger drives the repulsion while it is down.
        touchId = e.pointerId
        pointer.touch = true
        pointer.hovering = true
        burst(x, y)
      } else {
        burst(x, y)
      }
    }

    function onPointerUp(e: PointerEvent) {
      if (touchId === null || e.pointerId !== touchId) return
      touchId = null
      pointer.touch = false
      pointer.hovering = false
      wake()
    }

    function onPointerLeave() {
      if (!pointer.hovering || pointer.touch) return
      pointer.hovering = false
      wake()
    }

    function onWindowBlur() {
      touchId = null
      pointer.touch = false
      pointer.hovering = false
    }

    function onResize() {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        const w = window.innerWidth
        const h = window.innerHeight
        if (w === width && h === height) return
        width = w
        height = h
        pointer.hovering = false
        touchId = null
        buildParticles(false)
      }, 140)
    }

    buildParticles(true)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('blur', onWindowBlur)
    document.documentElement.addEventListener('pointerleave', onPointerLeave)
    window.addEventListener('resize', onResize)

    // When the paused lyric has fully dissolved, the word mark gathers again.
    let previousStage = getStage()
    const unsubscribeStage = subscribeStage(() => {
      const currentStage = getStage()
      if (currentStage === previousStage) return
      previousStage = currentStage
      if (currentStage === 'title') {
        pointer.hovering = false
        pointer.touch = false
        touchId = null
        buildParticles(!reducedMotion.matches)
      }
    })

    let cancelled = false
    // Re-rasterise once the web font is in (the first pass may use a fallback serif).
    document.fonts?.ready.then(() => {
      if (!cancelled && !disposed) buildParticles(true)
    })

    return () => {
      cancelled = true
      disposed = true
      unsubscribeStage()
      cancelAnimationFrame(raf)
      window.clearTimeout(resizeTimer)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('blur', onWindowBlur)
      document.documentElement.removeEventListener('pointerleave', onPointerLeave)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return (
    <section className="hero-title" aria-label="LeeKLong">
      <canvas ref={canvasRef} aria-hidden="true" />
      <h1 className="sr-only">LeeKLong</h1>
    </section>
  )
}
