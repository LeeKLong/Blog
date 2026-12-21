export type Stage = 'title' | 'lyrics'

let stage: Stage = 'title'
const listeners = new Set<() => void>()

export function getStage() {
  return stage
}

export function setStage(next: Stage) {
  if (next === stage) return
  stage = next
  for (const listener of listeners) listener()
}

export function subscribeStage(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
