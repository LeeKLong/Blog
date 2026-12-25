/**
 * Lyric size, as a percentage of the fitted size (100 = the size the layout
 * picks for the current device). Stored as a simple preference.
 */
const STORAGE_KEY = 'leeklong:lyric-size'

export const LYRIC_SIZE_MIN = 60
export const LYRIC_SIZE_MAX = 160
export const LYRIC_SIZE_STEP = 5
export const LYRIC_SIZE_DEFAULT = 100

function readStored(): number {
  try {
    const raw = Number(window.localStorage.getItem(STORAGE_KEY))
    if (Number.isFinite(raw) && raw > 0) {
      return Math.min(LYRIC_SIZE_MAX, Math.max(LYRIC_SIZE_MIN, Math.round(raw)))
    }
  } catch {
    /* storage unavailable: fall through to the default */
  }
  return LYRIC_SIZE_DEFAULT
}

let size = readStored()
const listeners = new Set<() => void>()

export function getLyricSize(): number {
  return size
}

export function setLyricSize(next: number) {
  const clamped = Math.min(LYRIC_SIZE_MAX, Math.max(LYRIC_SIZE_MIN, Math.round(next)))
  if (clamped === size) return
  size = clamped
  try {
    window.localStorage.setItem(STORAGE_KEY, String(clamped))
  } catch {
    /* ignore */
  }
  for (const listener of listeners) listener()
}

export function subscribeLyricSize(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
