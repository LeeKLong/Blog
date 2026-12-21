/** Whether the player should start music on its own when the page loads. */
const STORAGE_KEY = 'leeklong:autoplay'

/** False until the visitor answers the first-visit prompt or flips the About switch. */
let chosen = false
let enabled = true

try {
  const stored = window.localStorage.getItem(STORAGE_KEY)
  if (stored === '0') {
    chosen = true
    enabled = false
  } else if (stored === '1') {
    chosen = true
  }
} catch {
  /* storage unavailable: keep the in-memory defaults */
}

const listeners = new Set<() => void>()

export function hasAutoplayChoice() {
  return chosen
}

export function getAutoplay() {
  return enabled
}

export function setAutoplay(next: boolean) {
  if (chosen && next === enabled) return
  chosen = true
  enabled = next
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0')
  } catch {
    /* ignore */
  }
  for (const listener of listeners) listener()
}

export function subscribeAutoplay(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
