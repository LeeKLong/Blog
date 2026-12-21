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
