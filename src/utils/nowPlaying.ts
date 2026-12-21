export type NowPlayingSnapshot = {
  /** True while a playable track is loaded. */
  active: boolean
  mid: string
  title: string
  artist: string
  /** Playback position in seconds. */
  time: number
  playing: boolean
}

let snapshot: NowPlayingSnapshot = {
  active: false,
  mid: '',
  title: '',
  artist: '',
  time: 0,
  playing: false,
}

const listeners = new Set<() => void>()

/**
 * Optional live clock for per-frame consumers (lyric dust). The player points
 * this at its audio element so the wind effect sees the exact playback time
 * rather than the throttled snapshot. Returns null before the player mounts.
 */
let timeProvider: (() => number) | null = null

export function setPlaybackTimeProvider(provider: (() => number) | null) {
  timeProvider = provider
}

/** Current playback position in seconds, as fresh as the audio element allows. */
export function getPlaybackTime(): number {
  if (timeProvider) {
    const t = timeProvider()
    if (Number.isFinite(t) && t >= 0) return t
  }
  return snapshot.time
}

export function getNowPlaying() {
  return snapshot
}

export function subscribeNowPlaying(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const KEYS: (keyof NowPlayingSnapshot)[] = ['active', 'mid', 'title', 'artist', 'time', 'playing']

export function updateNowPlaying(patch: Partial<NowPlayingSnapshot>) {
  let changed = false
  for (const key of KEYS) {
    if (key in patch && patch[key] !== snapshot[key]) {
      changed = true
      break
    }
  }
  if (!changed) return
  snapshot = { ...snapshot, ...patch }
  for (const listener of listeners) listener()
}
