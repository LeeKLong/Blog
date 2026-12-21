/**
 * Whether lyric dust drifts away in the wind once its character has been sung.
 * Stored as a simple preference; the wind is on unless the visitor turns it off.
 */
const STORAGE_KEY = 'leeklong:lyric-wind'

let enabled = true

try {
  if (window.localStorage.getItem(STORAGE_KEY) === '0') enabled = false
} catch {
  /* storage unavailable: keep the in-memory default */
}

const listeners = new Set<() => void>()

export function getLyricWind(): boolean {
  return enabled
}

export function setLyricWind(next: boolean) {
  if (next === enabled) return
  enabled = next
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0')
  } catch {
    /* ignore */
  }
  for (const listener of listeners) listener()
}

export function subscribeLyricWind(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
