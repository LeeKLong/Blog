/**
 * Chrome flow background renderer.
 *
 * One full-screen triangle drawn with WebGL2; the whole picture is computed
 * per pixel by a single fragment shader. The shader is adapted from the
 * "Flow Gradient" generator on gradientshub.com, which in turn credits
 * https://github.com/kubai087/glasswork (MIT, Copyright (c) 2026 Kubai087).
 */

export type ChromePalette = readonly [string, string, string, string, string]

/** Dark palette used by the original "Chrome" scene. */
export const CHROME_PALETTE: ChromePalette = [
  '#0b1823',
  '#364555',
  '#d4e0ee',
  '#d2e3ff',
  '#ffffff',
]

export interface ChromeFlowOptions {
  /** Five gradient stops, dark to light. */
  palette?: ChromePalette
  /** Wave bending, percent. Default 65. */
  warp?: number
  /** Wave density, percent. Default 100. */
  frequency?: number
  /** Highlight softness, percent. Default 33. */
  softness?: number
  /** Highlight strength, percent. Default 82. */
  rim?: number
  /** Additive glow, percent. Default 74. */
  glow?: number
  /** Groove shadow, percent. Default 91. */
  shadow?: number
  /** Vignette, percent. Default 10. */
  vignette?: number
  /** Film grain, percent. Default 8. */
  grain?: number
  /** Animation speed, percent. Default 100. */
  speed?: number
  /** Saturation, percent. Default 100. */
  saturation?: number
  /** Brightness, percent. Default 100. */
  brightness?: number
  /** Contrast, percent. Default 100. */
  contrast?: number
  /** Zoom, percent. Default 100. */
  zoom?: number
  /** Rotation in degrees. Default 0. */
  angle?: number
  /** Pan offset in percent of the canvas. Default 0. */
  panX?: number
  panY?: number
  /** Extra resolution multiplier on top of devicePixelRatio. Default 1. */
  scale?: number
  /** Upper bound for devicePixelRatio. Default 2. */
  maxDpr?: number
  /** Frame rate cap. Default 60. */
  maxFps?: number
  /** Play the entrance animation on mount. Default true. */
  intro?: boolean
  /** Entrance duration in milliseconds. Default 2300. */
  introDuration?: number
}

export interface ChromeFlow {
  /** Morph the five gradient stops to a new palette (smoothly, unless reduced motion). */
  setPalette(palette: ChromePalette): void
  /** Stop the animation and release GPU resources. */
  dispose(): void
}

const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;

uniform vec2 uRes, frameSize;
uniform float uTime;
uniform vec3 palette[5];
uniform float warp, grain, zoom, saturation, brightness, contrast, angle;
uniform float softness, rim, shadow, glow, vignette, panX, panY, frequency;

out vec4 outColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float bell(float d, float width) {
  float x = d / width;
  return exp(-x * x);
}

// Design-space position: covers the canvas, applies zoom, rotation and pan.
vec2 point() {
  float c = cos(angle), s = sin(angle);
  float scale = max(frameSize.x / uRes.x, frameSize.y / uRes.y);
  return mat2(c, s, -s, c) * (gl_FragCoord.xy - .5 * frameSize) / (scale * zoom)
    + (.5 + vec2(panX, panY)) * uRes;
}

// Shared grade: vignette, saturation, contrast/brightness, grain dither.
void finish(vec3 color) {
  float coverScale = max(frameSize.x / uRes.x, frameSize.y / uRes.y);
  vec2 edge = (gl_FragCoord.xy - .5 * frameSize) / (coverScale * uRes);
  color *= 1. - vignette * dot(edge, edge) * 1.75;
  color = mix(vec3(dot(color, vec3(.2126, .7152, .0722))), color, saturation);
  color = ((color - .5) * contrast + .5) * brightness;
  color += (hash(gl_FragCoord.xy) - .5) * grain;
  outColor = vec4(clamp(color, 0., 1.), 1.);
}

void main() {
  vec2 uv = point() / uRes - .5;
  float t = uTime * .085;
  float x = uv.x + .19 * uv.y;
  float a = frequency * 3.8 * x + t;
  // Signed distance to the wave crest: tilted plane plus two drifting sines.
  float d = uv.y + .25 * x + warp * (.31 * sin(a) + .095 * sin(1.8 * a - t * 1.4));
  float blur = .008 + .105 * softness;
  float reflection = d + .055 * cos(a * 1.4 + t);

  // Every band below is the same wave sampled at an offset with a gaussian bell.
  vec3 c = mix(palette[0], palette[1], smoothstep(-.45, .35, d));
  c = mix(c, palette[2], bell(reflection - .24, .18 + blur));
  c = mix(c, palette[3], bell(d + .21, .09 + blur) * (.62 + .28 * sin(a + t)));
  c = mix(c, palette[0], shadow * .62 * bell(d - .015, .066));
  c += glow * .21 * palette[3] * bell(d + .10, .17);
  c += rim * palette[4] * bell(d + .079, blur) * (.57 + .28 * cos(a));
  finish(c);
}`

const DEFAULTS = {
  warp: 65,
  frequency: 100,
  softness: 33,
  rim: 82,
  glow: 74,
  shadow: 91,
  vignette: 10,
  grain: 8,
  speed: 100,
  saturation: 100,
  brightness: 100,
  contrast: 100,
  zoom: 100,
  angle: 0,
  panX: 0,
  panY: 0,
  scale: 1,
  maxDpr: 2,
  maxFps: 60,
  intro: true,
  introDuration: 2300,
} as const

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const easeOutCubic = (x: number) => 1 - (1 - x) ** 3
const smoothstep = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a))
  return k * k * (3 - 2 * k)
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16)
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ]
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('Unable to create WebGL shader.')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'unknown error'
    gl.deleteShader(shader)
    throw new Error(`Shader compile failed: ${log}`)
  }
  return shader
}

/**
 * Mount the chrome gradient on a canvas. The animation starts immediately and
 * stops on its own when the user prefers reduced motion (a still frame stays).
 */
export function createChromeFlow(
  canvas: HTMLCanvasElement,
  options: ChromeFlowOptions = {},
): ChromeFlow {
  const cfg = { ...DEFAULTS, ...options }

  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
  })
  if (!gl) throw new Error('WebGL2 is not available in this browser.')

  const vert = compile(gl, gl.VERTEX_SHADER, VERT)
  const frag = compile(gl, gl.FRAGMENT_SHADER, FRAG)
  const program = gl.createProgram()
  if (!program) throw new Error('Unable to create WebGL program.')
  gl.attachShader(program, vert)
  gl.attachShader(program, frag)
  gl.bindAttribLocation(program, 0, 'aPos')
  gl.linkProgram(program)
  gl.deleteShader(vert)
  gl.deleteShader(frag)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'unknown error'
    gl.deleteProgram(program)
    throw new Error(`Program link failed: ${log}`)
  }

  // One oversized triangle covers the viewport: (-1,-1) (3,-1) (-1,3).
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  const loc = (name: string) => gl.getUniformLocation(program, name)
  const uniforms = {
    uRes: loc('uRes'),
    frameSize: loc('frameSize'),
    uTime: loc('uTime'),
    palette: loc('palette[0]'),
    warp: loc('warp'),
    grain: loc('grain'),
    zoom: loc('zoom'),
    saturation: loc('saturation'),
    brightness: loc('brightness'),
    contrast: loc('contrast'),
    angle: loc('angle'),
    softness: loc('softness'),
    rim: loc('rim'),
    shadow: loc('shadow'),
    glow: loc('glow'),
    vignette: loc('vignette'),
    panX: loc('panX'),
    panY: loc('panY'),
    frequency: loc('frequency'),
  }

  const palette = new Float32Array(
    (options.palette ?? CHROME_PALETTE).flatMap(hexToRgb),
  )
  const paletteTarget = palette.slice()

  let elapsed = 0
  /** Milliseconds since mount, clamped to introDuration. */
  let introTime = 0
  let last = 0
  let raf = 0
  let disposed = false
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const frameInterval = 1000 / Math.max(1, cfg.maxFps)

  const draw = (dtSeconds = 0) => {
    // Ease the live palette toward the target so track changes bleed in softly.
    if (dtSeconds > 0) {
      let away = 0
      const k = 1 - Math.exp(-dtSeconds / 0.9)
      for (let i = 0; i < palette.length; i += 1) {
        const diff = paletteTarget[i] - palette[i]
        palette[i] += diff * k
        if (Math.abs(diff) > away) away = Math.abs(diff)
      }
      if (away < 0.0005) palette.set(paletteTarget)
    }

    const { width: w, height: h } = canvas

    // Entrance: the sheet starts as a dim, flat, heavily softened diagonal and
    // "sets" into sharp, waving chrome.
    const raw = !cfg.intro || cfg.introDuration <= 0 || reducedMotion.matches
      ? 1
      : clamp01(introTime / cfg.introDuration)
    const settle = easeOutCubic(clamp01(raw / 0.62))
    const reveal = easeOutCubic(clamp01(raw / 0.45))
    const warpScale = 0.22 + 0.78 * settle
    const softScale = 2.4 - 1.4 * settle
    const glowScale = 0.25 + 0.75 * smoothstep(0.2, 0.92, raw)
    const brightnessScale = 0.56 + 0.44 * reveal
    const contrastScale = 0.84 + 0.16 * settle

    gl.viewport(0, 0, w, h)
    gl.useProgram(program)
    gl.uniform2f(uniforms.uRes, w, h)
    gl.uniform2f(uniforms.frameSize, w, h)
    gl.uniform1f(uniforms.uTime, elapsed)
    gl.uniform3fv(uniforms.palette, palette)
    gl.uniform1f(uniforms.warp, (cfg.warp / 100) * warpScale)
    gl.uniform1f(uniforms.frequency, cfg.frequency / 100)
    gl.uniform1f(uniforms.softness, (cfg.softness / 100) * softScale)
    gl.uniform1f(uniforms.rim, cfg.rim / 100)
    gl.uniform1f(uniforms.glow, (cfg.glow / 100) * glowScale)
    gl.uniform1f(uniforms.shadow, cfg.shadow / 100)
    gl.uniform1f(uniforms.vignette, cfg.vignette / 100)
    gl.uniform1f(uniforms.grain, cfg.grain / 500)
    gl.uniform1f(uniforms.saturation, cfg.saturation / 100)
    gl.uniform1f(uniforms.brightness, (cfg.brightness / 100) * brightnessScale)
    gl.uniform1f(uniforms.contrast, (cfg.contrast / 100) * contrastScale)
    gl.uniform1f(uniforms.zoom, cfg.zoom / 100)
    gl.uniform1f(uniforms.angle, (cfg.angle * Math.PI) / 180)
    gl.uniform1f(uniforms.panX, cfg.panX / 100)
    gl.uniform1f(uniforms.panY, cfg.panY / 100)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, cfg.maxDpr)
    const w = Math.max(1, Math.round(canvas.clientWidth * cfg.scale * dpr))
    const h = Math.max(1, Math.round(canvas.clientHeight * cfg.scale * dpr))
    if (canvas.width === w && canvas.height === h) return
    canvas.width = w
    canvas.height = h
    draw()
  }

  const tick = (now: number) => {
    if (disposed) return
    raf = requestAnimationFrame(tick)
    const delta = now - last
    if (delta < frameInterval) return
    last = now
    if (reducedMotion.matches) return
    // Clamp the step so a hidden tab never causes a visible jump.
    const step = Math.min(delta, 100)
    elapsed += (step / 1000) * (cfg.speed / 100)
    if (introTime < cfg.introDuration) introTime = Math.min(cfg.introDuration, introTime + step)
    draw(step / 1000)
  }

  resize()
  draw()
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  window.addEventListener('resize', resize)
  raf = requestAnimationFrame(tick)

  return {
    setPalette(next) {
      if (disposed) return
      paletteTarget.set(next.flatMap(hexToRgb))
      if (reducedMotion.matches) {
        palette.set(paletteTarget)
        draw()
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(raf)
      observer.disconnect()
      window.removeEventListener('resize', resize)
      gl.deleteProgram(program)
      gl.deleteBuffer(buffer)
    },
  }
}
