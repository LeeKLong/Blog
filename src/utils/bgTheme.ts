/**
 * Which scene the WebGL background renders. Stored as a simple preference.
 */
export type BgTheme =
  | 'chrome'
  | 'tide'
  | 'reeds'
  | 'pearl'
  | 'orbit'
  | 'mesh'
  | 'mist'

export const BG_THEMES: ReadonlyArray<{ value: BgTheme; label: string }> = [
  { value: 'chrome', label: 'Chrome 液态金属' },
  { value: 'tide', label: 'Tide 潮汐' },
  { value: 'reeds', label: 'Reeds 芦苇' },
  { value: 'pearl', label: 'Pearl 珍珠' },
  { value: 'orbit', label: 'Orbit 轨道' },
  { value: 'mesh', label: 'Mesh 网格' },
  { value: 'mist', label: 'Mist 薄雾' },
]

const STORAGE_KEY = 'leeklong:bg-theme'
const DEFAULT_THEME: BgTheme = 'chrome'

function isTheme(value: unknown): value is BgTheme {
  return BG_THEMES.some((theme) => theme.value === value)
}

function readStored(): BgTheme {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (isTheme(raw)) return raw
  } catch {
    /* storage unavailable: fall through to the default */
  }
  return DEFAULT_THEME
}

let theme = readStored()
const listeners = new Set<() => void>()

export function getBgTheme(): BgTheme {
  return theme
}

export function setBgTheme(next: BgTheme) {
  if (next === theme || !isTheme(next)) return
  theme = next
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* ignore */
  }
  for (const listener of listeners) listener()
}

export function subscribeBgTheme(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
