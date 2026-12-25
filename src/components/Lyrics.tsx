import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  computeCharEnds,
  fetchLyrics,
  type LyricLine,
} from '../utils/lyrics'
import { getLyricWind, subscribeLyricWind } from '../utils/lyricWind'
import { getLyricSize, subscribeLyricSize } from '../utils/lyricSize'
import { getNowPlaying, subscribeNowPlaying } from '../utils/nowPlaying'
import { setStage } from '../utils/stage'
import LyricParticles from './LyricParticles'

/** Session cache so replaying a track does not refetch its lyric. */
const lyricCache = new Map<string, LyricLine[] | null>()

/** Highlight a line slightly early so the eye lands with the vocal. */
const LEAD = 0.12

/** Pause choreography: hold the line, let it dissolve, then bring the title back. */
const HOLD_MS = 420
const DISPERSE_MS = 720

type Phase = 'idle' | 'shown' | 'leaving'

/** QQ sometimes leads the lyric with a "Song - Artist" credit line. */
function stripTitleLine(lines: LyricLine[], title: string, artist: string): LyricLine[] {
  if (!lines.length) return lines
  const first = lines[0]
  if (!first.text.includes(' - ')) return lines
  if ((title && first.text.includes(title)) || (artist && first.text.includes(artist))) {
    return lines.slice(1)
  }
  return lines
}

/**
 * Lyric source: fetches the LRC for the current track, tracks the playback
 * position and hands the current / previous / next line to the particle
 * renderer. The word mark stays on screen while idle or paused; lyrics take
 * its place only while music is actually playing.
 */
export default function Lyrics() {
  const { mid, title, artist, time, playing } = useSyncExternalStore(
    subscribeNowPlaying,
    getNowPlaying,
  )
  const windEnabled = useSyncExternalStore(subscribeLyricWind, getLyricWind)
  const sizePercent = useSyncExternalStore(subscribeLyricSize, getLyricSize)
  const [rawLines, setRawLines] = useState<LyricLine[] | null>(null)

  useEffect(() => {
    if (!mid) {
      setRawLines(null)
      return
    }
    const cached = lyricCache.get(mid)
    if (cached !== undefined) {
      setRawLines(cached)
      return
    }
    let cancelled = false
    setRawLines(null)
    fetchLyrics(mid)
      .then((parsed) => {
        const result = parsed.length ? parsed : null
        lyricCache.set(mid, result)
        if (!cancelled) setRawLines(result)
      })
      .catch((err) => {
        console.warn('[Lyrics] 歌词获取失败', err)
        lyricCache.set(mid, null)
        if (!cancelled) setRawLines(null)
      })
    return () => {
      cancelled = true
    }
  }, [mid])

  const lines = useMemo(
    () => (rawLines ? stripTitleLine(rawLines, title, artist) : null),
    [rawLines, title, artist],
  )

  const index = useMemo(() => {
    if (!lines?.length) return -1
    let current = 0
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].time <= time + LEAD) current = i
      else break
    }
    return current
  }, [lines, time])

  const current = lines && index >= 0 && index < lines.length ? lines[index] : null
  const prev = current && lines && index > 0 ? lines[index - 1] : null
  const next = current && lines && index < lines.length - 1 ? lines[index + 1] : null
  const hasLine = current !== null

  /** When each character of the current line finishes being sung. */
  const charEnds = useMemo(() => {
    if (!current || !lines || index < 0) return null
    const nextTime = index + 1 < lines.length ? lines[index + 1].time : null
    return computeCharEnds(current, nextTime)
  }, [current, lines, index])

  const [phase, setPhase] = useState<Phase>('idle')
  const phaseRef = useRef<Phase>('idle')
  const timers = useRef<{ hold?: number; disperse?: number }>({})

  const transition = (nextPhase: Phase) => {
    phaseRef.current = nextPhase
    setPhase(nextPhase)
  }

  useEffect(() => {
    const clearTimers = () => {
      window.clearTimeout(timers.current.hold)
      window.clearTimeout(timers.current.disperse)
      timers.current = {}
    }
    clearTimers()

    if (playing && hasLine) {
      transition('shown')
      setStage('lyrics')
      return clearTimers
    }

    if (playing) {
      transition('idle')
      setStage('title')
      return clearTimers
    }

    // Paused or stopped. Only a line that is actually on screen gets the
    // hold → dissolve sequence; everything else can just go idle.
    if (phaseRef.current !== 'shown') {
      if (phaseRef.current === 'leaving') {
        transition('idle')
        setStage('title')
      }
      return clearTimers
    }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      transition('idle')
      setStage('title')
      return clearTimers
    }

    // Keep the lyric layer up while the dust lingers, then dissolves.
    setStage('lyrics')
    timers.current.hold = window.setTimeout(() => {
      transition('leaving')
      timers.current.disperse = window.setTimeout(() => {
        transition('idle')
        setStage('title')
      }, DISPERSE_MS)
    }, HOLD_MS)

    return clearTimers
  }, [playing, hasLine])

  const lyricVisible = hasLine && phase !== 'idle'

  return (
    <div className="lyrics" data-visible={lyricVisible} aria-hidden="true">
      <LyricParticles
        current={current?.text ?? null}
        prev={prev?.text ?? null}
        next={next?.text ?? null}
        charEnds={charEnds}
        wind={windEnabled}
        size={sizePercent / 100}
        visible={lyricVisible}
        leaving={phase === 'leaving'}
      />
    </div>
  )
}
