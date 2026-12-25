/**
 * Flow gradient background renderer.
 *
 * One full-screen triangle drawn with WebGL2; the whole picture is computed
 * per pixel by a single fragment shader. Seven scenes are available: Chrome,
 * Tide, Reeds, Pearl, Orbit, Mesh and Mist. They are adapted from the "Flow
 * Gradient" generator on gradientshub.com, which in turn credits
 * https://github.com/kubai087/glasswork (MIT, Copyright (c) 2026 Kubai087).
 */

export type ChromePalette = readonly [string, string, string, string, string]

export type BackgroundScene =
  | 'chrome'
  | 'tide'
  | 'reeds'
  | 'pearl'
  | 'orbit'
  | 'mesh'
  | 'mist'

/** Scene order doubles as the index the fragment shader switches on. */
export const SCENE_ORDER = [
  'chrome',
  'tide',
  'reeds',
  'pearl',
  'orbit',
  'mesh',
  'mist',
] as const

/** Dark palette used by the original "Chrome" scene. */
export const CHROME_PALETTE: ChromePalette = [
  '#0b1823',
  '#364555',
  '#d4e0ee',
  '#d2e3ff',
  '#ffffff',
]

/** Light "Tide" palette: cream sky, cyan swell, deep blue sea. */
export const TIDE_PALETTE: ChromePalette = [
  '#abbddd',
  '#ffe6af',
  '#00acf0',
  '#d4efff',
  '#0739c8',
]

export const SCENE_PALETTES: Record<BackgroundScene, ChromePalette> = {
  chrome: CHROME_PALETTE,
  tide: TIDE_PALETTE,
  reeds: ['#25473e', '#537f53', '#b8c86a', '#e2dfa5', '#f6efcf'],
  pearl: ['#657d96', '#bbcbd7', '#ebf0f5', '#fffdfb', '#ffffff'],
  orbit: ['#010619', '#003f9c', '#1088ff', '#bcdfff', '#ffe8ff'],
  mesh: ['#94edff', '#267fff', '#34bcff', '#c6efff', '#0351ce'],
  mist: ['#f8c7ac', '#7b9bce', '#d48ca1', '#6462b7', '#fff5bd'],
}

export interface ChromeFlowOptions {
  /** Scene to start with. Default `chrome`. */
  scene?: BackgroundScene
  /** Five gradient stops, dark to light. Defaults to the scene's palette. */
  palette?: ChromePalette
  /** Wave bending, percent. Default 65. */
  warp?: number
  /** Wave density, percent. Default 100. */
  frequency?: number
  /** Blob focus for the Mesh scene, 0-100. Default 64. */
  focus?: number
  /** Highlight softness, percent. Defaults to the scene preset. */
  softness?: number
  /** Highlight strength, percent. Defaults to the scene preset. */
  rim?: number
  /** Additive glow, percent. Defaults to the scene preset. */
  glow?: number
  /** Groove shadow, percent. Defaults to the scene preset. */
  shadow?: number
  /** Vignette, percent. Defaults to the scene preset. */
  vignette?: number
  /** Film grain, percent. Defaults to the scene preset. */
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
  /** Cross-fade to another scene, palette and tuning included. */
  setScene(scene: BackgroundScene): void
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
uniform float focus;
// Scene indices (see SCENE_ORDER); cross-fading mixes A into B by uBlend.
uniform int uSceneA, uSceneB;
uniform float uBlend;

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

float mask(float d, float width) {
  return smoothstep(-width, width, d);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = m * p;
    a *= 0.5;
  }
  return v;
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

vec3 chromeScene() {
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
  return c;
}

vec3 tideScene() {
  vec2 uv = point() / uRes;
  float x = uv.x, y = 1. - uv.y, t = uTime * .17;
  float a = (x - .45) * frequency;
  float swell = .08 * warp * sin(t + a * 4.);
  float horizon = .39 + .048 * cos(a * 5. + t * .35) + swell;
  vec3 c = mix(palette[0], palette[1], smoothstep(-.08, .37, y));

  // Distant hill behind the swell.
  float peak = horizon - .158 * bell(a + .12 + .08 * sin(t), .157);
  vec3 hill = mix(palette[2], palette[4], smoothstep(-.29, .15, a));
  c = mix(c, hill, mask(y - peak, .025 + softness * .16));

  // Sea below the horizon with a warm glint on the crest.
  float d = y - horizon;
  vec3 sea = mix(palette[2], palette[4], smoothstep(.32, 1.05, y + .09 * cos(a * 7. - t)));
  sea = mix(sea, palette[3], .66 * bell(a - .14, .38) * bell(d, .22));
  c = mix(c, sea, mask(d, .015 + softness * .065));
  c += vec3(1., .52, .47) * glow * .7 * bell(d, .016 + softness * .02) * bell(a + .06, .29);

  // Thin foam arc rolling across the foreground.
  float arc = .49 + .19 * sin(a * 3.7 + .52 + .34 * sin(t)) + .07 * warp * sin(a * 6. - t);
  float v = y - arc;
  vec3 veil = mix(palette[3], palette[2], smoothstep(.22, .89, x));
  c = mix(c, veil, mask(d, .03) * mask(-v, .025) * (.34 + .49 * bell(a + .18, .27)));
  c += vec3(.85, .94, 1.) * rim * bell(v, .0018 + softness * .006) * bell(a + .19, .43);
  c += glow * .24 * bell(v, .078);

  // Low bank of mist near the bottom edge.
  c = mix(c, palette[3], .6 * mask(y - .88 + .14 * cos(a * 7. + t), .12) * smoothstep(.2, .52, abs(a)));
  return c;
}

vec3 reedsScene() {
  vec2 p = point() / uRes;
  float t = uTime * .17;
  float n = 21. * frequency;
  float col = floor((p.x - .5) * n + .5);
  float x = col / n;
  float peak = .18 + .13 * warp * sin(t + 3. * x)
    + .61 * exp(-10. * pow(abs(x - .11 * cos(t)), 1.7));
  float v = peak - p.y + .04 * warp * sin(col * .86 + t * 2.);
  float f = .75 + softness * .57;
  vec3 c = mix(palette[0], palette[1], smoothstep(-.13, .22 * f, v));
  c = mix(c, palette[2], smoothstep(.08, .39 * f, v));
  c = mix(c, palette[3], smoothstep(.27, .56 * f, v) * (.7 + .34 * glow));
  c = mix(c, palette[4], smoothstep(.39, .72 * f, v));
  float stripe = fract((p.x - .5) * n + .5);
  c += bell(v - .28, .23) * (.055 * rim * stripe - .055 * shadow * (1. - stripe));
  return c;
}

vec3 pearlScene() {
  vec2 p = point() / uRes;
  float t = uTime * .18;
  float u = p.x - p.y * .38 * warp;
  float f = fract(u * 7. * frequency + .15 * sin(t));
  float x = u + .17 * f;
  float v = .49 + .31 * sin(8. * x + t) * cos(4. * p.y - t * .6)
    + .22 * sin(10. * p.y + 4. * x + t);
  v += .27 * glow * f - .26 * shadow * (1. - f);
  vec3 c = mix(palette[0], palette[1], smoothstep(-.2, .44, v));
  c = mix(c, palette[2], smoothstep(.22, .73, v));
  c = mix(c, palette[3], smoothstep(.58, 1., v));
  return mix(c, palette[4], rim * .6 * bell(f - 1., .02 + softness * .24));
}

vec3 orbitScene() {
  vec2 p = point() / uRes;
  float t = uTime * .12;
  float x = p.x + .08 * sin(t);
  float y = p.y - .78 - .1 * cos(t);
  float r = length(vec2(x + .55, y * (.6 + warp)));
  float phase = r * 6. * frequency - .24 * t;
  float f = fract(phase);
  float v = clamp(.09 + .61 * (1. - p.y) + .31 * bell(x - .76, .54) - .27 * p.y
    + .26 * cos(x * 3. + .42) + .12 * (1. - p.y), 0., 1.);
  v += .11 * glow * bell(f - .88, .23) - shadow * .13 * (1. - f);
  vec3 c = mix(palette[0], palette[1], smoothstep(.06, .52, v));
  c = mix(c, palette[2], smoothstep(.37, .71, v));
  c = mix(c, palette[3], smoothstep(.64, .92, v));
  c = mix(c, palette[4], smoothstep(.84, 1.1, v));
  c += rim * .22 * bell(f - .973, .008 + softness * .15) * smoothstep(.02, .54, v);
  return c;
}

vec3 meshScene() {
  float ar = uRes.x / uRes.y;
  vec2 p = point() / uRes.y;
  float t = uTime * .12;
  vec2 q = p + warp * vec2(fbm(p * 1.2 + t), fbm(p * 1.2 - t + 3.1)) - warp * .5;
  vec3 color = vec3(0.);
  float total = 0.;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec2 c = vec2(.5 * ar, .5) + vec2(
      cos(t * (.7 + .13 * fi) + fi * 1.7) * .46 * ar,
      sin(t * (.9 + .11 * fi) + fi * 2.3) * .42);
    float w = 1. / (pow(length(q - c), focus) + .015);
    color += w * palette[i];
    total += w;
  }
  color /= total;
  color *= .94 + .1 * fbm(p * 2. - t);
  return color;
}

vec3 mistScene() {
  vec2 p = point() / uRes;
  float t = uTime * .065;
  vec2 q = p * frequency * 1.75;
  float n = fbm(q + vec2(t, -t));
  float h = p.y + warp * (fbm(q * 1.45 + n + t * .54) - .48);
  vec3 c = mix(palette[0], palette[1], smoothstep(.32, 1., h));
  c = mix(palette[2], c, smoothstep(.16, .75, h));
  c = mix(palette[3], c, smoothstep(-.1, .35, h));
  float sun = length(
    (p - vec2(.37 + .16 * sin(t), .48 + .07 * cos(t))) * vec2(uRes.x / uRes.y, 1.)
  );
  c = mix(c, palette[4], bell(sun, .085 + .35 * softness) * (.65 + glow * .32));
  c += rim * .26 * bell(h - .5, .09);
  c *= 1. - shadow * .55 * (1. - n);
  return c;
}

vec3 renderScene(int id) {
  if (id == 0) return chromeScene();
  if (id == 1) return tideScene();
  if (id == 2) return reedsScene();
  if (id == 3) return pearlScene();
  if (id == 4) return orbitScene();
  if (id == 5) return meshScene();
  return mistScene();
}

void main() {
  vec3 color = renderScene(uSceneA);
  if (uSceneA != uSceneB && uBlend > 0.) {
    color = mix(color, renderScene(uSceneB), uBlend);
  }
  finish(color);
}`

const DEFAULTS = {
  warp: 65,
  frequency: 100,
  focus: 64,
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

/**
 * Per-scene tuning from the GradientsHub presets: softness, rim, glow and
 * shadow are percentages; grain is a percentage (divided by 500 in the
 * shader); focus is the 0-100 slider (remapped in the shader); vignette is
 * percent. Scene looks also carry the palette's light/dark choice.
 */
interface SceneLook {
  softness: number
  rim: number
  glow: number
  shadow: number
  grain: number
  vignette: number
  focus: number
}

const SCENE_LOOKS: Record<BackgroundScene, SceneLook> = {
  chrome: { softness: 33, rim: 82, glow: 74, shadow: 91, grain: 8, vignette: 10, focus: 64 },
  tide: { softness: 34, rim: 82, glow: 74, shadow: 0, grain: 4, vignette: 10, focus: 64 },
  reeds: { softness: 35, rim: 12, glow: 88, shadow: 12, grain: 4, vignette: 0, focus: 64 },
  pearl: { softness: 38, rim: 72, glow: 62, shadow: 57, grain: 4, vignette: 0, focus: 64 },
  orbit: { softness: 21, rim: 45, glow: 52, shadow: 44, grain: 4, vignette: 10, focus: 64 },
  mesh: { softness: 0, rim: 0, glow: 0, shadow: 0, grain: 4, vignette: 10, focus: 64 },
  mist: { softness: 45, rim: 24, glow: 65, shadow: 17, grain: 4, vignette: 10, focus: 64 },
}

const LOOK_KEYS = [
  'softness',
  'rim',
  'glow',
  'shadow',
  'grain',
  'vignette',
  'focus',
] as const

const sceneIndex = (scene: BackgroundScene) => SCENE_ORDER.indexOf(scene)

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
  const initialScene: BackgroundScene = options.scene ?? 'chrome'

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
    focus: loc('focus'),
    sceneA: loc('uSceneA'),
    sceneB: loc('uSceneB'),
    blend: loc('uBlend'),
  }

  const palette = new Float32Array(
    (options.palette ?? SCENE_PALETTES[initialScene]).flatMap(hexToRgb),
  )
  const paletteTarget = palette.slice()

  // Each scene carries its own palette and tuning values (see SCENE_LOOKS).
  // `look` is the live, eased copy so switching scenes morphs rather than
  // jumps; `sceneA` → `sceneB` is the cross-fade the shader runs alongside it.
  let sceneA = sceneIndex(initialScene)
  let sceneB = sceneA
  let blend = 1

  const preset = SCENE_LOOKS[initialScene]
  const look = {
    softness: options.softness ?? preset.softness,
    rim: options.rim ?? preset.rim,
    glow: options.glow ?? preset.glow,
    shadow: options.shadow ?? preset.shadow,
    grain: options.grain ?? preset.grain,
    vignette: options.vignette ?? preset.vignette,
    focus: options.focus ?? preset.focus,
  }
  const lookTarget = { ...look }

  let elapsed = 0
  /** Milliseconds since mount, clamped to introDuration. */
  let introTime = 0
  let last = 0
  let raf = 0
  let disposed = false
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const frameInterval = 1000 / Math.max(1, cfg.maxFps)

  const draw = (dtSeconds = 0) => {
    if (dtSeconds > 0) {
      // Ease the live palette toward the target so track changes bleed in softly.
      let away = 0
      const k = 1 - Math.exp(-dtSeconds / 0.9)
      for (let i = 0; i < palette.length; i += 1) {
        const diff = paletteTarget[i] - palette[i]
        palette[i] += diff * k
        if (Math.abs(diff) > away) away = Math.abs(diff)
      }
      if (away < 0.0005) palette.set(paletteTarget)

      // Cross-fade the scenes and their tuning on a slightly quicker curve.
      const ks = 1 - Math.exp(-dtSeconds / 0.65)
      if (sceneA !== sceneB) {
        blend += (1 - blend) * ks
        if (blend > 0.999) {
          sceneA = sceneB
          blend = 1
        }
      }
      for (const key of LOOK_KEYS) {
        const diff = lookTarget[key] - look[key]
        if (Math.abs(diff) < 0.0005) {
          look[key] = lookTarget[key]
          continue
        }
        look[key] += diff * ks
      }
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
    gl.uniform1f(uniforms.softness, (look.softness / 100) * softScale)
    gl.uniform1f(uniforms.rim, look.rim / 100)
    gl.uniform1f(uniforms.glow, (look.glow / 100) * glowScale)
    gl.uniform1f(uniforms.shadow, look.shadow / 100)
    gl.uniform1f(uniforms.vignette, look.vignette / 100)
    gl.uniform1f(uniforms.grain, look.grain / 500)
    gl.uniform1f(uniforms.focus, 1.4 + look.focus / 25)
    gl.uniform1i(uniforms.sceneA, sceneA)
    gl.uniform1i(uniforms.sceneB, sceneB)
    gl.uniform1f(uniforms.blend, sceneA === sceneB ? 0 : blend)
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
    setScene(next) {
      if (disposed) return
      const index = sceneIndex(next)
      if (index < 0 || index === sceneB) return
      const target = SCENE_LOOKS[next]
      Object.assign(lookTarget, target)
      paletteTarget.set(SCENE_PALETTES[next].flatMap(hexToRgb))
      if (reducedMotion.matches) {
        sceneA = sceneB = index
        blend = 1
        palette.set(paletteTarget)
        Object.assign(look, target)
        draw()
      } else {
        // Fade from whatever is on screen now into the requested scene.
        sceneA = sceneB
        sceneB = index
        blend = 0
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
