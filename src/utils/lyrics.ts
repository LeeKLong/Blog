import { jsonp } from './jsonp'
import { decryptQrcHex, parseQrc, type QrcLine } from './qrc'

const LYRIC_API = 'https://u.y.qq.com/cgi-bin/musicu.fcg'

export type LyricWord = {
  text: string
  /** Absolute start / end in seconds. */
  start: number
  end: number
}

export type LyricLine = {
  /** Start time in seconds. */
  time: number
  text: string
  /** Duration in seconds, when the source provides one (QRC). */
  duration?: number
  /** Word / segment timings, when available (QRC). */
  words?: LyricWord[]
}

type LyricData = {
  lyric?: string
  /** QQ returns 1 / 0 as numbers (or numeric strings). */
  qrc?: string | number
}

type LyricResponse = {
  req_0?: {
    code?: number
    data?: LyricData
  }
}

/** Decode a base64 UTF-8 string (QQ returns plain lyrics encoded this way). */
function decodeBase64Utf8(input: string): string {
  const binary = atob(input.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder('utf-8').decode(bytes)
}

async function requestLyric(mid: string, qrc: boolean): Promise<LyricData | null> {
  const payload = {
    req_0: {
      module: 'music.musichallSong.PlayLyricInfo',
      method: 'GetPlayLyricInfo',
      param: {
        songMID: mid,
        songID: 0,
        trans: 0,
        type: 1,
        format: 'json',
        ...(qrc ? { qrc: 1, crypt: 1 } : {}),
      },
    },
    comm: { ct: 24, cv: 0 },
  }
  const res = await jsonp<LyricResponse>(
    `${LYRIC_API}?data=${encodeURIComponent(JSON.stringify(payload))}`,
  )
  const code = res?.req_0?.code ?? 0
  if (code !== 0) throw new Error(`lyric api error: ${code}`)
  return res?.req_0?.data ?? null
}

const TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g

/** Credit lines ("作词：…", "Lyrics by: …") are metadata, not lyrics. */
const CREDIT_RE =
  /^(作词|作曲|编曲|填词|制作|监制|出品|发行|混音|母带|录音|和声|配唱|吉他|贝斯|鼓|键盘|弦乐|钢琴|人声|演唱|原唱|词|曲|企划|统筹|宣发|策划|封面|经纪|艺人|宣传|营销|推广|版权|文案|设计|导演|拍摄|剪辑|调色|特效|鸣谢|感谢|音乐|OP|SP|ISRC)[^:：]{0,6}[:：]/i
const EN_CREDIT_RE =
  /^(lyrics?|words|composed|composer|producer|produced|arranged?|arranger|written|mixing|mixed|mastering|mastered|recorded|recording|engineer(?:ed|ing)?|vocals?|guitar|bass|drums?|keys?|piano|strings|executive producer|music)\b[^:：]{0,30}[:：]/i

function isCredit(text: string): boolean {
  return CREDIT_RE.test(text) || EN_CREDIT_RE.test(text)
}

/** Parse an LRC document into timestamped lines, ignoring metadata tags. */
export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of lrc.split(/\r?\n/)) {
    TAG_RE.lastIndex = 0
    const stamps: number[] = []
    let match: RegExpExecArray | null
    while ((match = TAG_RE.exec(raw))) {
      const minutes = Number(match[1])
      const seconds = Number(match[2])
      const frac = match[3] ? Number(match[3].padEnd(3, '0').slice(0, 3)) / 1000 : 0
      stamps.push(minutes * 60 + seconds + frac)
    }
    if (!stamps.length) continue
    const text = raw.replace(TAG_RE, '').trim()
    if (!text || isCredit(text)) continue
    for (const time of stamps) lines.push({ time, text })
  }
  lines.sort((a, b) => a.time - b.time)
  // Drop exact duplicates (repeated tags are common in exported LRC files).
  return lines.filter((line, i) => {
    const prev = lines[i - 1]
    return !prev || prev.time !== line.time || prev.text !== line.text
  })
}

function qrcToLyrics(source: QrcLine[]): LyricLine[] {
  const lines: LyricLine[] = []
  for (const line of source) {
    const text = line.text.trim()
    if (!text || isCredit(text)) continue
    lines.push({ time: line.time, duration: line.duration, text, words: line.words })
  }
  return lines
}

/**
 * Fetch timed lyrics for a QQ Music songmid.
 *
 * First asks for QRC (word-level timing). When the song has no QRC, or the
 * ciphertext cannot be decoded in this browser, it falls back to the plain
 * line-timed LRC from the same endpoint.
 */
export async function fetchLyrics(mid: string): Promise<LyricLine[]> {
  let data: LyricData | null = null
  try {
    data = await requestLyric(mid, true)
  } catch (err) {
    console.warn('[Lyrics] QRC 请求失败，回退普通歌词', err)
  }

  const hasQrc = !!data && String(data.qrc) === '1'
  if (hasQrc && typeof data?.lyric === 'string' && data.lyric) {
    const hex = data.lyric.trim()
    if (hex.length % 16 === 0 && /^[0-9a-fA-F]+$/.test(hex)) {
      try {
        const lines = qrcToLyrics(parseQrc(await decryptQrcHex(hex)))
        if (lines.length) return lines
      } catch (err) {
        console.warn('[Lyrics] QRC 解码失败，回退普通歌词', err)
      }
    }
  }

  if (!data || hasQrc) {
    try {
      data = await requestLyric(mid, false)
    } catch (err) {
      console.warn('[Lyrics] 歌词获取失败', err)
      return []
    }
  }

  const lyric = data?.lyric
  if (typeof lyric !== 'string' || !lyric) return []
  const lrc = lyric.includes('[0') ? lyric : decodeBase64Utf8(lyric)
  return parseLrc(lrc)
}

/**
 * End time (seconds) for every non-space character of a line, in reading
 * order. QRC word timings are split evenly between the characters they cover;
 * plain LRC lines are spread across the line's duration as an approximation.
 */
export function computeCharEnds(line: LyricLine, nextTime: number | null): number[] {
  const count = Array.from(line.text).filter((ch) => !/\s/.test(ch)).length
  if (!count) return []

  if (line.words?.length) {
    const ends: number[] = []
    for (const word of line.words) {
      const chars = Array.from(word.text).filter((ch) => !/\s/.test(ch)).length
      if (!chars) continue
      const span = Math.max(0, word.end - word.start)
      for (let i = 0; i < chars; i++) ends.push(word.start + (span * (i + 1)) / chars)
    }
    if (ends.length === count) return ends
  }

  const start = line.time
  let end = nextTime ?? 0
  if (line.duration && line.duration > 0.2) end = Math.max(end, start + line.duration)
  if (!(end > start)) end = start + 3
  const span = Math.min(Math.max(end - start, 0.6), 14)
  const ends: number[] = []
  for (let i = 0; i < count; i++) ends.push(start + (span * (i + 1)) / count)
  return ends
}
