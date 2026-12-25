import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { getPlaybackTime } from '../utils/nowPlaying'

const FONT_STACK =
  '"Cormorant Garamond", "ZCOOL XiaoWei", "Songti SC", "STSong", "SimSun", serif'
const FONT_WEIGHT = 500
const MAX_PARTICLES = 18000
/** Phones get a denser dust field so thin glyph strokes stay legible. */
const MAX_PARTICLES_NARROW = 22000
/** Coverage below this is dropped: low enough to keep antialiased hairlines. */
const ALPHA_FLOOR = 40
/** Backing-store ceiling, so a huge window on a dense display cannot stall a frame. */
const MAX_BACKING_PIXELS = 18_000_000
/** `?debug=lyric` shows dpr / lattice pitch / particle count in the corner. */
const DEBUG = /[?&]debug=lyric\b/.test(window.location.search)

// Particle physics, in CSS pixels and seconds.
const SPRING = 40
const DAMPING = 9.4
const REPEL_RADIUS = 72
const REPEL_FORCE = 1600

/** A full-height CJK glyph: the reference for how tall a line should look. */
const REF_GLYPH = '国'
/** Side margin to the device edge, as a share of the viewport. */
const SIDE_MARGIN = 0.075
/** The lyric block keeps clear of the top / bottom of the screen. */
const TOP_MARGIN = 0.1
const BOTTOM_MARGIN = 0.16

interface SceneProps {
  current: string | null
  prev: string | null
  next: string | null
  /** End time (playback seconds) for each non-space character of `current`. */
  charEnds: number[] | null
  /** Once a character is sung, let its dust drift off in the breeze. */
  wind: boolean
  /** Size multiplier on the fitted size (1 = as fitted for this device). */
  size: number
  visible: boolean
  /** Paused: the line lets go of its dust and disperses. */
  leaving: boolean
}

interface Point {
  x: number
  y: number
  alpha: number
  /** Edge length of the grain drawn for this sample, in CSS pixels. */
  size: number
  /** Playback second at which this pixel's character is sung; Infinity = never drifts. */
  windAt: number
}

/** The glyphs rasterised once at device resolution, ready to be sampled. */
interface Raster {
  data: Uint8ClampedArray
  cw: number
  ch: number
  boxes: CharBox[]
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
  /** Edge length of the grain in device pixels, fixed at build time. */
  sDev: number
  alpha: number
  windAt: number
  /** Playback second when the drift began; -1 while still attached to the glyph. */
  windStart: number
  /** Where this grain let go of the glyph (may be displaced by the pointer). */
  windOx: number
  windOy: number
  windDir: number
  windSpeed: number
  windTtl: number
  windPhase: number
  windFreq: number
}

interface CharBox {
  x0: number
  x1: number
  y0: number
  y1: number
  windAt: number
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
  /** Velocity decay per second; soft wind drifts far, bursts stop quickly. */
  drag: number
}

interface Layout {
  curFont: string
  secFont: string
  curSize: number
  secSize: number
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
 * Wrap into at most `maxLines` lines of roughly equal width: the narrowest
 * box that still fits, found by bisection (a narrower box can only add
 * lines). Returns null when even the full box needs more than `maxLines`,
 * which means the caller has to shrink the font.
 */
function wrapBalanced(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: string,
  maxWidth: number,
  maxLines: number,
): string[] | null {
  ctx.font = font
  if (!text.trim()) return []
  const full = ctx.measureText(text).width
  if (full <= maxWidth) return [text.trimEnd()]
  if (wrapText(ctx, text, font, maxWidth).length > maxLines) return null

  let lo = full / (maxLines + 1)
  let hi = maxWidth
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2
    if (wrapText(ctx, text, font, mid).length <= maxLines) hi = mid
    else lo = mid
  }
  return wrapText(ctx, text, font, hi)
}

/** Remaining brightness of a particle that is drifting away in the wind. */
function windFade(p: Particle, playTime: number): number {
  if (p.windStart < 0) return 1
  const age = playTime - p.windStart
  if (age < 0) return 1
  const u = age / p.windTtl
  if (u >= 1) return 0
  return (1 - u) ** 1.35
}

/** Analytic drift: eases off the glyph into a breeze toward the upper right. */
function placeWind(p: Particle, age: number) {
  const ramp = 1 - Math.exp(-age * 2.4)
  const travel = p.windSpeed * (age - ramp / 2.4)
  // Sway grows out of zero so the dust never pops sideways on release.
  const sway = Math.sin(p.windPhase + age * p.windFreq) * 15 * Math.min(1, age * 2.2)
  const cos = Math.cos(p.windDir)
  const sin = Math.sin(p.windDir)
  p.x = p.windOx + cos * travel - sin * sway
  p.y = p.windOy + sin * travel + cos * sway
}

/**
 * The running lyric rendered as chrome dust: every glyph is sampled into
 * particles, the active line sits big in the centre (where LeeKLong lives),
 * and previous / next lines hover dim above and below. Changing lines blows
 * the old dust apart and re-forms the new ones; the pointer gently scatters
 * whatever it brushes past. With the wind option on, dust belonging to a
 * character that has already been sung drifts away and fades.
 */
export default function LyricParticles({
  current,
  prev,
  next,
  charEnds,
  wind,
  size,
  visible,
  leaving,
}: SceneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const debugRef = useRef<HTMLDivElement>(null)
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
    /** Wind option live state and the current line's per-character end times. */
    let windEnabled = false
    /** Size multiplier from the slider in the about panel. */
    let sizeScale = 1
    /** Hidden probe used to read the safe-area insets. */
    let insetEl: HTMLDivElement | null = null
    let liveCharEnds: number[] | null = null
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
    /** Timestamp after which newly scattered dust has settled enough for release. */
    let windReadyAt = 0
    let resizeTimer: number | undefined
    let dprQuery: MediaQueryList | null = null
    let fontToken = 0
    let off: HTMLCanvasElement | null = null
    let offCtx: CanvasRenderingContext2D | null = null
    /** Active finger while dragging across the lyric; null when no touch is down. */
    let touchId: number | null = null

    const pointer = { x: -9999, y: -9999, hovering: false, touch: false }
    /** Lattice pitch actually used for the last build, for the debug overlay. */
    let pitchInfo = { cur: 0, sec: 0 }
    /** Font sizes / line count of the last build, for the debug overlay. */
    let sizeInfo = { cur: 0, sec: 0, lines: 0 }

    /** Round a CSS length onto the device pixel grid so glyphs rasterise sharp. */
    function snap(value: number) {
      return Math.round(value * dpr) / dpr
    }

    /**
     * Backing-store scale. Capped at 3, and additionally held under a pixel
     * budget so a huge window on a dense display cannot stall a frame.
     */
    function pickDpr(w = width, h = height) {
      const raw = window.devicePixelRatio || 1
      const area = Math.max(1, w * h)
      let next = Math.min(raw, 3)
      if (area * next * next > MAX_BACKING_PIXELS) {
        next = Math.max(1, Math.sqrt(MAX_BACKING_PIXELS / area))
      }
      return next
    }

    function metrics() {
      const narrow = width < 640
      const short = height <= 640
      const curSize = snap(
        narrow
          ? clamp(width * 0.092, 28, 46)
          : short
            ? clamp(width * 0.038, 24, 52)
            : clamp(width * 0.05, 32, 82),
      )
      const secSize = snap(
        short ? clamp(width * 0.015, 14, 20) : clamp(width * 0.019, 17, 28),
      )
      const gap = short ? Math.max(8, height * 0.02) : clamp(height * 0.016, 10, 22)
      return { curSize, secSize, gap }
    }

    /** Safe-area insets (notch, rounded corners, home indicator) in CSS px. */
    function readInsets() {
      if (!insetEl) {
        insetEl = document.createElement('div')
        insetEl.setAttribute('aria-hidden', 'true')
        insetEl.style.cssText =
          'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
          'padding:env(safe-area-inset-top) env(safe-area-inset-right) ' +
          'env(safe-area-inset-bottom) env(safe-area-inset-left)'
        document.body.appendChild(insetEl)
      }
      const style = window.getComputedStyle(insetEl)
      const px = (value: string) => Number.parseFloat(value) || 0
      return {
        top: px(style.paddingTop),
        right: px(style.paddingRight),
        bottom: px(style.paddingBottom),
        left: px(style.paddingLeft),
      }
    }

    /**
     * The size at which this line reads the same on every device, scaled by
     * the slider's preference. Two corrections on top of the viewport-derived
     * base size:
     *
     * - optical — Latin glyphs sit lower in the em box than CJK ones (and a
     *   line without ascenders lower still), so the same px size looks
     *   smaller. Measure the line's real ink height against a full-height
     *   reference glyph and scale the difference away.
     * - fit — a long line shrinks until it wraps into at most `maxLines`
     *   lines inside the margins, instead of spilling past them.
     */
    function fitSize(
      ctx: CanvasRenderingContext2D,
      text: string,
      baseSize: number,
      scale: number,
      maxWidth: number,
      maxLines: number,
    ) {
      const font = (size: number) => `${FONT_WEIGHT} ${size}px ${FONT_STACK}`
      const ink = (sample: string, size: number) => {
        ctx.font = font(size)
        const m = ctx.measureText(sample)
        return (m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0)
      }
      const ref = ink(REF_GLYPH, 100)
      const own = ink(text, 100)
      // No metrics support, or the line is already as tall as the reference.
      const optical = ref > 0 && own > 0 ? clamp(ref / own, 0.9, 1.32) : 1
      const target = Math.max(12, baseSize * optical * scale)
      const floor = Math.max(12, target * 0.58)
      let size = snap(target)
      for (let i = 0; i < 14; i++) {
        if (wrapBalanced(ctx, text, font(size), maxWidth, maxLines)) return size
        if (size <= floor) return size
        size = snap(Math.max(floor, size * 0.93))
      }
      return size
    }

    function computeLayout(): Layout | null {
      const probe = document.createElement('canvas').getContext('2d')
      if (!probe) return null
      const base = metrics()
      const inset = readInsets()
      const scale = sizeScale

      // Margins are measured from the device edges, inward past any notch.
      const side = clamp(width * SIDE_MARGIN, 18, 150)
      const curMax = Math.max(160, width - side * 2 - inset.left - inset.right)
      const secMax = curMax
      const bandTop = Math.max(inset.top, height * TOP_MARGIN)
      const bandBottom = height - Math.max(inset.bottom, height * BOTTOM_MARGIN)
      const gap = base.gap

      let curSize = base.curSize
      let secSize = base.secSize
      const text = scene.current ?? ''
      if (text.trim()) curSize = fitSize(probe, text, base.curSize, scale, curMax, 2)
      // Previous and next share one size, so fit the longer of the two.
      const sideText =
        (scene.prev ?? '').length >= (scene.next ?? '').length
          ? (scene.prev ?? '')
          : (scene.next ?? '')
      if (sideText.trim()) {
        secSize = fitSize(probe, sideText, base.secSize, scale, secMax, 2)
      }

      const measure = (
        sample: string,
        font: string,
        max: number,
        lines: number,
      ) => {
        const wrapped = wrapBalanced(probe, sample, font, max, lines)
        return wrapped ?? wrapText(probe, sample, font, max)
      }

      let curFont = `${FONT_WEIGHT} ${curSize}px ${FONT_STACK}`
      let secFont = `${FONT_WEIGHT} ${secSize}px ${FONT_STACK}`
      let curLines = measure(text, curFont, curMax, 2)
      let prevLines = measure(scene.prev ?? '', secFont, secMax, 2)
      let nextLines = measure(scene.next ?? '', secFont, secMax, 2)

      // The whole block has to fit between the top and bottom margins. Shrink
      // both sizes together until it does.
      const availH = Math.max(80, bandBottom - bandTop)
      for (let i = 0; i < 10; i++) {
        const blockH =
          curLines.length * curSize * 1.24 +
          (prevLines.length + nextLines.length) * (secSize * 1.45 + gap)
        if (blockH <= availH || curSize <= 14) break
        curSize = snap(Math.max(14, curSize * 0.94))
        secSize = snap(Math.max(11, secSize * 0.96))
        curFont = `${FONT_WEIGHT} ${curSize}px ${FONT_STACK}`
        secFont = `${FONT_WEIGHT} ${secSize}px ${FONT_STACK}`
        curLines = measure(text, curFont, curMax, 2)
        prevLines = measure(scene.prev ?? '', secFont, secMax, 2)
        nextLines = measure(scene.next ?? '', secFont, secMax, 2)
      }

      const curLineH = snap(curSize * 1.24)
      const secLineH = snap(secSize * 1.45)
      const curH = curLines.length * curLineH
      const prevH = prevLines.length * secLineH
      const nextH = nextLines.length * secLineH

      const curTop = snap((bandTop + bandBottom) / 2 - curH / 2)
      const prevTop = prevLines.length ? snap(curTop - gap - prevH) : curTop
      const nextTop = nextLines.length ? snap(curTop + curH + gap) : curTop + curH

      const pad = Math.ceil(curSize * 0.4)
      const y0 = Math.max(0, Math.floor(Math.min(prevTop, curTop) - pad))
      const y1 = Math.min(
        height,
        Math.ceil(Math.max(nextTop + nextH, curTop + curH) + pad),
      )

      return {
        curFont,
        secFont,
        curSize,
        secSize,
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

    /** Draw the three lines at device resolution and read the coverage back. */
    function rasterize(layout: Layout): Raster | null {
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

      const cx = snap(width / 2)

      o.font = layout.curFont
      o.fillStyle = '#ffffff'
      layout.curLines.forEach((line, i) => {
        o.fillText(line, cx, snap(layout.curTop + (i + 0.5) * layout.curLineH))
      })

      o.font = layout.secFont
      o.fillStyle = 'rgba(255, 255, 255, 0.56)'
      layout.prevLines.forEach((line, i) => {
        o.fillText(line, cx, snap(layout.prevTop + (i + 0.5) * layout.secLineH))
      })
      layout.nextLines.forEach((line, i) => {
        o.fillText(line, cx, snap(layout.nextTop + (i + 0.5) * layout.secLineH))
      })

      const data = o.getImageData(0, 0, cw, ch).data

      // Box of every non-space character on the active line, so sampled pixels
      // can be linked to the moment that character finishes being sung.
      const boxes: CharBox[] = []
      if (liveCharEnds?.length && layout.curLines.length) {
        const ends = liveCharEnds
        o.font = layout.curFont
        let k = 0
        layout.curLines.forEach((line, lineIndex) => {
          const chars = Array.from(line)
          const xStart = cx - o.measureText(line).width / 2
          const cy = snap(layout.curTop + (lineIndex + 0.5) * layout.curLineH)
          let prevW = 0
          for (let i = 0; i < chars.length; i++) {
            const nextW = o.measureText(chars.slice(0, i + 1).join('')).width
            if (!/\s/.test(chars[i])) {
              const end = ends[k]
              k += 1
              if (typeof end === 'number' && Number.isFinite(end)) {
                boxes.push({
                  x0: xStart + prevW,
                  x1: xStart + nextW,
                  y0: cy - layout.curLineH / 2,
                  y1: cy + layout.curLineH / 2,
                  windAt: end,
                })
              }
            }
            prevW = nextW
          }
        })
      }

      return { data, cw, ch, boxes }
    }

    /**
     * Walk the raster on a lattice of `stepCur` / `stepSec` device pixels
     * (fractional, accumulated — so 125% and 175% scaling get the same density
     * as 100% instead of being rounded to a coarser grid). The active line gets
     * its own pitch; the dim lines above and below a slightly finer one, since
     * their strokes are thinner. Every grain is sized to close the lattice, so
     * the glyph reads as a solid shape rather than a field of dots.
     */
    function scan(
      raster: Raster,
      layout: Layout,
      stepCur: number,
      stepSec: number,
    ): Point[] {
      const { data, cw, ch, boxes } = raster
      const curTop = layout.curTop
      const curBottom = layout.curTop + layout.curLines.length * layout.curLineH
      const points: Point[] = []

      let yAcc = 0
      while (yAcc < ch) {
        const y = Math.floor(yAcc)
        const py = layout.y0 + (y + 0.5) / dpr
        const inCur = py >= curTop && py <= curBottom
        const step = Math.max(1, inCur ? stepCur : stepSec)
        const sizeCss = step / dpr
        yAcc += step

        for (let xAcc = 0; xAcc < cw; xAcc += step) {
          const x = Math.floor(xAcc)
          const a = data[(y * cw + x) * 4 + 3]
          if (a <= ALPHA_FLOOR) continue
          const px = (x + 0.5) / dpr
          let windAt = Infinity
          if (boxes.length && inCur) {
            for (const box of boxes) {
              if (px >= box.x0 && px <= box.x1 && py >= box.y0 && py <= box.y1) {
                windAt = box.windAt
                break
              }
            }
          }
          points.push({
            x: px,
            y: py,
            alpha: Math.min(1, (a / 255) ** 0.72),
            size: sizeCss * (1.02 + Math.random() * 0.22),
            windAt,
          })
        }
      }
      return points
    }

    function rebuildPoints(assemble: boolean) {
      const narrow = width < 640
      dpr = pickDpr()
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))

      const layout = computeLayout()
      const hasText =
        layout &&
        (layout.curLines.length || layout.prevLines.length || layout.nextLines.length)
      const raster = layout && hasText ? rasterize(layout) : null
      if (!layout || !hasText || !raster) {
        particles = []
        ghosts = []
        bounds = { left: width / 2, right: width / 2, top: height / 2, bottom: height / 2 }
        pitchInfo = { cur: 0, sec: 0 }
        sizeInfo = { cur: 0, sec: 0, lines: 0 }
        report()
        draw(1)
        return
      }
      sizeInfo = {
        cur: layout.curSize,
        sec: layout.secSize,
        lines: layout.curLines.length,
      }

      // Lattice pitch in device pixels, derived from the glyph size in CSS
      // pixels so the density no longer depends on how the display is scaled.
      // Never coarser than 3 device px, and never so coarse that a stroke of
      // the active line loses its shape (hard floor: 12 grains per em).
      const maxParticles = narrow ? MAX_PARTICLES_NARROW : MAX_PARTICLES
      const curCeil = Math.max(1, (layout.curSize * dpr) / 12)
      const secCeil = Math.max(1, (layout.secSize * dpr) / 8)
      let stepCur = clamp(
        Math.min(clamp(layout.curSize / 40, 1, 1.6), 3 / dpr) * dpr,
        1,
        curCeil,
      )
      let stepSec = clamp(
        Math.min(clamp(layout.secSize / 16, 1, 1.45), 2.5 / dpr) * dpr,
        1,
        secCeil,
      )

      let points = scan(raster, layout, stepCur, stepSec)
      // Over budget: thin out the supporting lines first, the active line only
      // as a last resort, and never past the ceiling.
      for (let guard = 0; points.length > maxParticles && guard < 8; guard++) {
        if (stepSec < secCeil) stepSec = Math.min(secCeil, stepSec * 1.15)
        else if (stepCur < curCeil) stepCur = Math.min(curCeil, stepCur * 1.15)
        else break
        points = scan(raster, layout, stepCur, stepSec)
      }
      pitchInfo = { cur: stepCur / dpr, sec: stepSec / dpr }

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
        // Park each grain on a whole device pixel. A sample sits at the centre
        // of a pixel, so an even-sized grain would rest exactly on a rounding
        // boundary (x + 0.5 - s/2 ends in .5): the spring only has to leave it
        // a hair off home for the drawn square to flip to the neighbouring
        // pixel, which reads as a faint shiver on an otherwise still glyph.
        const sDev = Math.max(1, Math.round(p.size * dpr))
        const hx = (Math.floor(p.x * dpr - sDev / 2) + sDev / 2) / dpr
        const hy = (Math.floor(p.y * dpr - sDev / 2) + sDev / 2) / dpr
        let ox = 0
        let oy = 0
        if (scatter) {
          const angle = Math.random() * Math.PI * 2
          const radius = 36 + Math.random() ** 1.5 * 240
          ox = Math.cos(angle) * radius
          oy = Math.sin(angle) * radius * 0.6
        }
        return {
          hx,
          hy,
          x: hx + ox,
          y: hy + oy,
          vx: 0,
          vy: 0,
          size: sDev / dpr,
          sDev,
          alpha: p.alpha,
          windAt: p.windAt,
          windStart: -1,
          windOx: hx,
          windOy: hy,
          // A gentle breeze heading up and to the right, varied per grain.
          windDir: -0.46 + (Math.random() - 0.5) * 0.56,
          windSpeed: 34 + Math.random() * 86,
          windTtl: 1.15 + Math.random() * 0.95,
          windPhase: Math.random() * Math.PI * 2,
          windFreq: 2.6 + Math.random() * 3.2,
        }
      })

      fadeDuration = scatter ? 680 : 0
      fadeStart = performance.now()
      // Scattered dust needs most of a second on the springs before it has
      // settled onto its glyph; releasing it earlier peels it off mid-air.
      windReadyAt = fadeStart + (scatter ? 540 : 0)
      report()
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
      const playTime = getPlaybackTime()
      // With the wind on, a line change shouldn't blow the old dust outwards:
      // whatever is still aloft just keeps riding the same breeze and fades.
      // Pausing still uses the radial burst as its "disperse" gesture.
      const softWind = !leave && windEnabled
      ghosts = []
      for (const p of particles) {
        const fade = windFade(p, playTime)
        if (fade <= 0.02) continue
        if (softWind) {
          const started = p.windStart >= 0
          const age = started ? Math.max(0, playTime - p.windStart) : 0
          const speed = started
            ? p.windSpeed * (1 - Math.exp(-2.4 * age))
            : p.windSpeed * 0.3
          ghosts.push({
            x: p.x,
            y: p.y,
            vx: Math.cos(p.windDir) * speed,
            vy: Math.sin(p.windDir) * speed,
            size: p.size,
            alpha: p.alpha * fade,
            life: 0,
            ttl: started ? Math.max(0.3, p.windTtl - age) : 0.9 + Math.random() * 0.5,
            drag: 0.15,
          })
          continue
        }
        const dx = p.x - cx
        const dy = p.y - cy
        const d = Math.hypot(dx, dy) || 1
        const speed = leave ? 90 + Math.random() * 300 : 40 + Math.random() * 260
        ghosts.push({
          x: p.x,
          y: p.y,
          vx: p.vx + (dx / d) * speed + (Math.random() - 0.5) * 50,
          vy: p.vy + (dy / d) * speed * 0.75 + (Math.random() - 0.5) * 50,
          size: p.size,
          alpha: p.alpha * fade,
          life: 0,
          ttl: leave ? 0.46 + Math.random() * 0.26 : 0.42 + Math.random() * 0.26,
          drag: 2.4,
        })
      }
    }

    /** Soft nudge away from a point: dust drifts off the cursor, never explodes. */
    function burst(px: number, py: number) {
      const reach = 150
      for (const p of particles) {
        if (p.windStart >= 0) continue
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

    /**
     * Every grain is drawn on the device pixel grid: a fractional position
     * would let the browser anti-alias each square into a blurry 2×2 smudge,
     * which is what made low-density (100% / 125% scaled) screens look soft.
     */
    function draw(fade: number, playTime = getPlaybackTime()) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#ffffff'

      for (const g of ghosts) {
        const alpha = g.alpha * Math.max(0, 1 - g.life / g.ttl)
        if (alpha <= 0.003) continue
        ctx.globalAlpha = alpha * 0.85
        const s = Math.max(1, Math.round(g.size * dpr))
        ctx.fillRect(
          Math.round(g.x * dpr - s / 2),
          Math.round(g.y * dpr - s / 2),
          s,
          s,
        )
      }

      const base = fade * 0.96
      for (const p of particles) {
        const alpha = p.alpha * base * windFade(p, playTime)
        if (alpha <= 0.003) continue
        ctx.globalAlpha = alpha
        const s = p.sDev
        ctx.fillRect(
          Math.round(p.x * dpr - s / 2),
          Math.round(p.y * dpr - s / 2),
          s,
          s,
        )
      }
      ctx.globalAlpha = 1
    }

    /** `?debug=lyric`: surface the numbers that decide how sharp the dust is. */
    function report() {
      if (!DEBUG || !debugRef.current) return
      debugRef.current.textContent =
        `dpr ${dpr.toFixed(2)} · ${width}×${height} · ` +
        `pitch ${pitchInfo.cur.toFixed(2)}/${pitchInfo.sec.toFixed(2)} css · ` +
        `${particles.length} particles · ` +
        `${Math.round(sizeScale * 100)}% ${sizeInfo.cur.toFixed(0)}/${sizeInfo.sec.toFixed(0)}px ` +
        `${sizeInfo.lines} line${sizeInfo.lines === 1 ? '' : 's'}`
    }

    function step(now: number) {
      raf = 0
      if (disposed || !isVisible) return
      const dt = Math.min(Math.max((now - last) / 1000, 0.001), 0.032)
      last = now
      const playTime = getPlaybackTime()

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
          const drag = Math.max(0, 1 - g.drag * dt)
          g.vx *= drag
          g.vy *= drag
        }
        ghosts = ghosts.filter((g) => g.life < g.ttl)
      }

      const { hovering, x: px, y: py, touch } = pointer
      // A fingertip hides the glyphs right under it, so touch pushes a wider ring.
      const radius = touch ? REPEL_RADIUS * 1.45 : REPEL_RADIUS
      const reachSq = radius * radius
      const windLive = windEnabled && !reducedMotion.matches
      let windPending = false

      for (const p of particles) {
        if (p.windAt !== Infinity) {
          // Seeking back before a glyph was finished lets its dust settle again.
          if (p.windStart >= 0 && playTime < p.windAt - 0.05) {
            p.windStart = -1
            p.x = p.hx
            p.y = p.hy
            p.vx = 0
            p.vy = 0
          }
          if (windLive) {
            if (p.windStart < 0) {
              // Only release dust that has settled on its glyph (or once the
              // whole line has formed). Dust still flying in from the scatter
              // cloud would otherwise peel off mid-air and look like a burst.
              const settled =
                Math.abs(p.x - p.hx) + Math.abs(p.y - p.hy) < 8 ||
                now >= windReadyAt
              if (playTime >= p.windAt && settled) {
                // Characters held back while the line formed leave as a short
                // stagger instead of all at once, so the opening word breathes
                // away rather than popping. Each starts from where it rests.
                const late = Math.max(0, playTime - p.windAt)
                const jitter = late > 0.08 ? Math.random() * Math.min(0.4, late) : 0
                p.windStart = playTime + jitter
                p.windOx = p.x
                p.windOy = p.y
              } else {
                windPending = true
              }
            }
            if (p.windStart >= 0) {
              const age = playTime - p.windStart
              if (age >= 0 && age < p.windTtl) {
                placeWind(p, age)
                moving = true
              } else if (age < 0) {
                windPending = true
              }
              // Drifted dust stays out of the spring, hidden once fully faded.
              continue
            }
          }
        }

        let ax = (p.hx - p.x) * SPRING - p.vx * DAMPING
        let ay = (p.hy - p.y) * SPRING - p.vy * DAMPING
        let pushed = false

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
            pushed = true
          }
        }

        p.vx += ax * dt
        p.vy += ay * dt
        p.x += p.vx * dt
        p.y += p.vy * dt

        const ex = p.x - p.hx
        const ey = p.y - p.hy
        const still = p.vx * p.vx + p.vy * p.vy <= 0.004 && ex * ex + ey * ey <= 0.01
        if (still) {
          // Settled: park exactly on the glyph. The loop keeps running while
          // anything else moves (a drifting grain, the cursor nearby), and a
          // particle left creeping towards home by float noise would sooner or
          // later cross a pixel boundary and twitch.
          if (!pushed) {
            p.x = p.hx
            p.y = p.hy
            p.vx = 0
            p.vy = 0
          }
        } else {
          moving = true
        }
      }

      draw(fade, playTime)
      if (moving || hovering || windPending) raf = requestAnimationFrame(step)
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
      const windChanged = nextProps.wind !== windEnabled
      const sizeChanged = nextProps.size !== sizeScale
      const endsChanged = nextProps.charEnds !== liveCharEnds
      windEnabled = nextProps.wind
      sizeScale = nextProps.size
      liveCharEnds = nextProps.charEnds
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
          report()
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

      if (!appeared && !changed) {
        if (sizeChanged) {
          // Re-fit the line in place: same words, new size, no scatter.
          ghosts = []
          rebuildPoints(false)
        } else if (endsChanged) {
          rebuildPoints(false)
        } else if (windChanged) {
          if (!windEnabled) {
            // Wind turned off: settle any dust already in flight back onto its glyph.
            for (const p of particles) {
              if (p.windStart >= 0) {
                p.windStart = -1
                p.x = p.hx
                p.y = p.hy
                p.vx = 0
                p.vy = 0
              }
            }
          }
          wake()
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

    /** Re-measure after a size or zoom change; the pitch depends on both. */
    function applyViewport() {
      const w = window.innerWidth
      const h = window.innerHeight
      const nextDpr = pickDpr(w, h)
      if (w === width && h === height && nextDpr === dpr) return
      width = w
      height = h
      pointer.hovering = false
      touchId = null
      if (isVisible) {
        ghosts = []
        rebuildPoints(false)
      } else {
        dpr = nextDpr
        canvas.width = Math.max(1, Math.round(width * dpr))
        canvas.height = Math.max(1, Math.round(height * dpr))
        report()
      }
    }

    function onResize() {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(applyViewport, 140)
    }

    /**
     * Dragging the window to a display with another scale (or zooming) can
     * leave the CSS size untouched, so `resize` never fires — watch the
     * resolution itself as well, otherwise the canvas just gets stretched.
     */
    function onDprChange() {
      watchDpr()
      applyViewport()
    }

    function watchDpr() {
      if (!window.matchMedia) return
      dprQuery?.removeEventListener('change', onDprChange)
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      dprQuery.addEventListener('change', onDprChange)
    }

    syncRef.current = sync
    watchDpr()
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
      insetEl?.remove()
      insetEl = null
      dprQuery?.removeEventListener('change', onDprChange)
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
    syncRef.current({ current, prev, next, charEnds, wind, size, visible, leaving })
  }, [current, prev, next, charEnds, wind, size, visible, leaving])

  return (
    <>
      <canvas ref={canvasRef} aria-hidden="true" />
      {DEBUG && createPortal(<div ref={debugRef} className="lyric-debug" />, document.body)}
    </>
  )
}
