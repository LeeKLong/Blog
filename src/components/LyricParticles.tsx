import { useEffect, useRef } from 'react'

const FONT_STACK =
  '"Cormorant Garamond", "ZCOOL XiaoWei", "Songti SC", "STSong", "SimSun", serif'
const FONT_WEIGHT = 500
const MAX_PARTICLES = 9000
/** Phones get a denser dust field so thin glyph strokes stay legible. */
const MAX_PARTICLES_NARROW = 12000

// Particle physics, in CSS pixels and seconds.
const SPRING = 40
const DAMPING = 9.4
const REPEL_RADIUS = 72
const REPEL_FORCE = 1600

interface SceneProps {
  current: string | null
  prev: string | null
  next: string | null
  visible: boolean
  /** Paused: the line lets go of its dust and disperses. */
  leaving: boolean
}

interface Point {
  x: number
  y: number
  alpha: number
}

interface Particle {
  /** Resting position on the glyph. */
  hx: number
  hy: number
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
}

interface Ghost {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  life: number
  ttl: number
}

interface Layout {
  curFont: string
  secFont: string
  curLines: string[]
  prevLines: string[]
  nextLines: string[]
  curLineH: number
  secLineH: number
  curTop: number
  prevTop: number
  nextTop: number
  y0: number
  y1: number
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

/** CJK glyphs / punctuation break anywhere, Latin words stay together. */
const TOKEN_RE =
  /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]|[^\s\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]+|\s+/g

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: string,
  maxWidth: number,
): string[] {
  ctx.font = font
  if (!text.trim()) return []
  const tokens = text.match(TOKEN_RE) ?? [text]
  const lines: string[] = []
  let line = ''

  const pushLine = () => {
    const trimmed = line.trimEnd()
    if (trimmed) lines.push(trimmed)
    line = ''
  }

  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      if (line) line += ' '
      continue
    }
    // A single word wider than the box is split by character.
    if (ctx.measureText(token).width > maxWidth) {
      for (const char of token) {
        if (line && ctx.measureText(line + char).width > maxWidth) pushLine()
        line += char
      }
      continue
    }
    if (line && ctx.measureText(line + token).width > maxWidth) pushLine()
    line += token
  }
  pushLine()
  return lines
}

/**
 * The running lyric rendered as chrome dust: every glyph is sampled into
 * particles, the active line sits big in the centre (where LeeKLong lives),
 * and previous / next lines hover dim above and below. Changing lines blows
 * the old dust apart and re-forms the new ones; the pointer gently scatters
 * whatever it brushes past.
 */
export default function LyricParticles({
  current,
  prev,
  next,
  visible,
  leaving,
}: SceneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const syncRef = useRef<(props: SceneProps) => void>(() => {})

  useEffect(() => {
    const canvasEl = canvasRef.current
    if (!canvasEl) return
    const context2d = canvasEl.getContext('2d')
    if (!context2d) return
    const canvas: HTMLCanvasElement = canvasEl
    const ctx: CanvasRenderingContext2D = context2d

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = 1
    let particles: Particle[] = []
    let ghosts: Ghost[] = []
    let isVisible = false
    let isLeaving = false
    let scene: { current: string | null; prev: string | null; next: string | null } = {
      current: null,
      prev: null,
      next: null,
    }
    let bounds = { left: 0, right: 0, top: 0, bottom: 0 }
    let raf = 0
    let last = 0
    let disposed = false
    let fadeStart = 0
    let fadeDuration = 0
    let resizeTimer: number | undefined
    let fontToken = 0
    let off: HTMLCanvasElement | null = null
    let offCtx: CanvasRenderingContext2D | null = null
    /** Active finger while dragging across the lyric; null when no touch is down. */
    let touchId: number | null = null

    const pointer = { x: -9999, y: -9999, hovering: false, touch: false }

    function metrics() {
      const narrow = width < 640
      const short = height <= 640
      const curSize = narrow
        ? clamp(width * 0.092, 28, 46)
        : short
          ? clamp(width * 0.038, 24, 52)
          : clamp(width * 0.05, 32, 82)
      const secSize = short
        ? clamp(width * 0.015, 14, 20)
        : clamp(width * 0.019, 17, 28)
      const gap = short ? Math.max(8, height * 0.02) : clamp(height * 0.016, 10, 22)
      return { curSize, secSize, gap }
    }

    function computeLayout(): Layout | null {
      const probe = document.createElement('canvas').getContext('2d')
      if (!probe) return null
      const { curSize, secSize, gap } = metrics()
      const curFont = `${FONT_WEIGHT} ${curSize}px ${FONT_STACK}`
      const secFont = `${FONT_WEIGHT} ${secSize}px ${FONT_STACK}`
      const curMax = Math.min(width * 0.9, 1220)
      const secMax = Math.min(width * 0.88, 980)

      const curLines = wrapText(probe, scene.current ?? '', curFont, curMax)
      const prevLines = wrapText(probe, scene.prev ?? '', secFont, secMax)
      const nextLines = wrapText(probe, scene.next ?? '', secFont, secMax)

      const curLineH = curSize * 1.24
      const secLineH = secSize * 1.45
      const curH = curLines.length * curLineH
      const prevH = prevLines.length * secLineH
      const nextH = nextLines.length * secLineH

      const curTop = height / 2 - curH / 2
      const prevTop = prevLines.length ? curTop - gap - prevH : curTop
      const nextTop = nextLines.length ? curTop + curH + gap : curTop + curH

      const pad = Math.ceil(curSize * 0.4)
      const y0 = Math.max(0, Math.floor(Math.min(prevTop, curTop) - pad))
      const y1 = Math.min(
        height,
        Math.ceil(Math.max(nextTop + nextH, curTop + curH) + pad),
      )

      return {
        curFont,
        secFont,
        curLines,
        prevLines,
        nextLines,
        curLineH,
        secLineH,
        curTop,
        prevTop,
        nextTop,
        y0,
        y1: Math.max(y1, y0 + 1),
      }
    }

    function samplePoints(step: number, layout: Layout): Point[] | null {
      const cw = Math.max(1, Math.ceil(width * dpr))
      const ch = Math.max(1, Math.ceil((layout.y1 - layout.y0) * dpr))
      if (!off) off = document.createElement('canvas')
      if (!offCtx) offCtx = off.getContext('2d', { willReadFrequently: true })
      if (!offCtx) return null
      if (off.width !== cw || off.height !== ch) {
        off.width = cw
        off.height = ch
      }
      const o = offCtx
      o.setTransform(1, 0, 0, 1, 0, 0)
      o.clearRect(0, 0, cw, ch)
      o.setTransform(dpr, 0, 0, dpr, 0, -layout.y0 * dpr)
      o.textAlign = 'center'
      o.textBaseline = 'middle'

      o.font = layout.curFont
      o.fillStyle = '#ffffff'
      layout.curLines.forEach((line, i) => {
        o.fillText(line, width / 2, layout.curTop + (i + 0.5) * layout.curLineH)
      })

      o.font = layout.secFont
      o.fillStyle = 'rgba(255, 255, 255, 0.56)'
      layout.prevLines.forEach((line, i) => {
        o.fillText(line, width / 2, layout.prevTop + (i + 0.5) * layout.secLineH)
      })
      layout.nextLines.forEach((line, i) => {
        o.fillText(line, width / 2, layout.nextTop + (i + 0.5) * layout.secLineH)
      })

      const data = o.getImageData(0, 0, cw, ch).data
      const points: Point[] = []
      for (let y = 0; y < ch; y += step) {
        for (let x = 0; x < cw; x += step) {
          const a = data[(y * cw + x) * 4 + 3]
          if (a > 64) {
            points.push({
              x: (x + 0.5) / dpr,
              y: layout.y0 + (y + 0.5) / dpr,
              alpha: Math.min(1, (a / 255) ** 0.72),
            })
          }
        }
      }
      return points
    }

    function rebuildPoints(assemble: boolean) {
      const narrow = width < 640
      dpr = Math.min(window.devicePixelRatio || 1, narrow ? 3 : 2)
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))

      const layout = computeLayout()
      const hasText =
        layout &&
        (layout.curLines.length || layout.prevLines.length || layout.nextLines.length)
      if (!layout || !hasText) {
        particles = []
        ghosts = []
        bounds = { left: width / 2, right: width / 2, top: height / 2, bottom: height / 2 }
        draw(1)
        return
      }

      // Sample spacing in CSS pixels: phones pack the dust tighter.
      const maxParticles = narrow ? MAX_PARTICLES_NARROW : MAX_PARTICLES
      let step = Math.max(1, Math.round((narrow ? 1.35 : 2.1) * dpr))
      let points = samplePoints(step, layout) ?? []
      while (points.length > maxParticles && step < 24) {
        step += 1
        points = samplePoints(step, layout) ?? []
      }

      if (points.length) {
        let left = Infinity
        let right = -Infinity
        let top = Infinity
        let bottom = -Infinity
        for (const p of points) {
          if (p.x < left) left = p.x
          if (p.x > right) right = p.x
          if (p.y < top) top = p.y
          if (p.y > bottom) bottom = p.y
        }
        bounds = { left, right, top, bottom }
      }

      const scatter = assemble && !reducedMotion.matches
      particles = points.map((p) => {
        let ox = 0
        let oy = 0
        if (scatter) {
          const angle = Math.random() * Math.PI * 2
          const radius = 36 + Math.random() ** 1.5 * 240
          ox = Math.cos(angle) * radius
          oy = Math.sin(angle) * radius * 0.6
        }
        return {
          hx: p.x,
          hy: p.y,
          x: p.x + ox,
          y: p.y + oy,
          vx: 0,
          vy: 0,
          size: 0.78 + Math.random() * 0.8 + p.alpha * 0.45,
          alpha: p.alpha,
        }
      })

      fadeDuration = scatter ? 680 : 0
      fadeStart = performance.now()
      wake()
    }

    /** Old line lets go of its glyphs: they drift outwards and fade. */
    function makeGhosts(leave = false) {
      if (!particles.length || reducedMotion.matches) {
        ghosts = []
        return
      }
      const cx = width / 2
      const cy = height / 2
      ghosts = particles.map((p) => {
        const dx = p.x - cx
        const dy = p.y - cy
        const d = Math.hypot(dx, dy) || 1
        const speed = leave ? 90 + Math.random() * 300 : 40 + Math.random() * 260
        return {
          x: p.x,
          y: p.y,
          vx: p.vx + (dx / d) * speed + (Math.random() - 0.5) * 50,
          vy: p.vy + (dy / d) * speed * 0.75 + (Math.random() - 0.5) * 50,
          size: p.size,
          alpha: p.alpha,
          life: 0,
          ttl: leave ? 0.46 + Math.random() * 0.26 : 0.42 + Math.random() * 0.26,
        }
      })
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

    function draw(fade: number) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = '#ffffff'

      for (const g of ghosts) {
        const alpha = g.alpha * Math.max(0, 1 - g.life / g.ttl)
        if (alpha <= 0.003) continue
        ctx.globalAlpha = alpha * 0.85
        ctx.fillRect(g.x - g.size / 2, g.y - g.size / 2, g.size, g.size)
      }

      const base = fade * 0.96
      for (const p of particles) {
        ctx.globalAlpha = p.alpha * base
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size)
      }
      ctx.globalAlpha = 1
    }

    function step(now: number) {
      raf = 0
      if (disposed || !isVisible) return
      const dt = Math.min(Math.max((now - last) / 1000, 0.001), 0.032)
      last = now

      let moving = false
      let fade = 1
      if (fadeDuration) {
        const t = Math.min(1, Math.max(0, (now - fadeStart) / fadeDuration))
        fade = t * t * (3 - 2 * t)
        if (t < 1) moving = true
      }

      if (ghosts.length) {
        moving = true
        for (const g of ghosts) {
          g.life += dt
          g.x += g.vx * dt
          g.y += g.vy * dt
          const drag = Math.max(0, 1 - 2.4 * dt)
          g.vx *= drag
          g.vy *= drag
        }
        ghosts = ghosts.filter((g) => g.life < g.ttl)
      }

      const { hovering, x: px, y: py, touch } = pointer
      // A fingertip hides the glyphs right under it, so touch pushes a wider ring.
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

      draw(fade)
      if (moving || hovering) raf = requestAnimationFrame(step)
    }

    function wake() {
      if (disposed || raf || !isVisible) return
      last = performance.now()
      raf = requestAnimationFrame(step)
    }

    /** Make sure the web fonts for the new lyric are in before sampling. */
    function ensureWebFonts() {
      if (!document.fonts) return
      const text = [scene.current, scene.prev, scene.next].filter(Boolean).join('')
      if (!text) return
      const font = `${FONT_WEIGHT} 40px ${FONT_STACK}`
      const token = ++fontToken
      if (document.fonts.check(font, text)) return
      document.fonts
        .load(font, text)
        .then(() => {
          if (disposed || token !== fontToken || !isVisible) return
          ghosts = []
          rebuildPoints(false)
        })
        .catch(() => {
          /* fall back to the system serif */
        })
    }

    function sync(nextProps: SceneProps) {
      const nextVisible = nextProps.visible && !!nextProps.current
      if (!nextVisible) {
        fontToken += 1
        isLeaving = false
        scene = { current: nextProps.current, prev: nextProps.prev, next: nextProps.next }
        if (isVisible || particles.length || ghosts.length) {
          isVisible = false
          particles = []
          ghosts = []
          if (raf) {
            cancelAnimationFrame(raf)
            raf = 0
          }
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.clearRect(0, 0, canvas.width, canvas.height)
        }
        return
      }

      if (nextProps.leaving) {
        fontToken += 1
        scene = { current: nextProps.current, prev: nextProps.prev, next: nextProps.next }
        isVisible = true
        if (!isLeaving) {
          isLeaving = true
          pointer.hovering = false
          pointer.touch = false
          touchId = null
          if (reducedMotion.matches) {
            particles = []
            ghosts = []
            draw(1)
          } else {
            makeGhosts(true)
            particles = []
            wake()
          }
        }
        return
      }

      // Leaving was interrupted (play resumed): re-form the current line.
      if (isLeaving) {
        isLeaving = false
        ghosts = []
        particles = []
        rebuildPoints(true)
        return
      }

      const changed =
        nextProps.current !== scene.current ||
        nextProps.prev !== scene.prev ||
        nextProps.next !== scene.next
      const appeared = !isVisible
      scene = { current: nextProps.current, prev: nextProps.prev, next: nextProps.next }
      isVisible = true

      if (appeared) {
        ghosts = []
        particles = []
        rebuildPoints(true)
      } else if (changed) {
        if (reducedMotion.matches) {
          ghosts = []
          rebuildPoints(false)
        } else {
          makeGhosts()
          rebuildPoints(true)
        }
      }

      if (appeared || changed) ensureWebFonts()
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
      if (!isVisible || isLeaving) return
      if (e.pointerType === 'touch') {
        // Dragging a finger acts like moving the cursor: the dust parts along the path.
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
      else if (pointer.hovering || wasHovering) wake()
    }

    function onPointerDown(e: PointerEvent) {
      if (!isVisible || isLeaving) return
      const x = e.clientX
      const y = e.clientY
      if (!insideText(x, y)) return
      pointer.x = x
      pointer.y = y
      if (e.pointerType === 'touch') {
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
      if (!pointer.hovering) return
      pointer.hovering = false
      wake()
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
        if (isVisible) {
          ghosts = []
          rebuildPoints(false)
        } else {
          dpr = Math.min(window.devicePixelRatio || 1, width < 640 ? 3 : 2)
          canvas.width = Math.max(1, Math.round(width * dpr))
          canvas.height = Math.max(1, Math.round(height * dpr))
        }
      }, 140)
    }

    syncRef.current = sync
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('blur', onWindowBlur)
    document.documentElement.addEventListener('pointerleave', onPointerLeave)
    window.addEventListener('resize', onResize)

    return () => {
      disposed = true
      syncRef.current = () => {}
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

  useEffect(() => {
    syncRef.current({ current, prev, next, visible, leaving })
  }, [current, prev, next, visible, leaving])

  return <canvas ref={canvasRef} aria-hidden="true" />
}
