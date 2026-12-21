import { jsonp } from './jsonp'

const LYRIC_API = 'https://u.y.qq.com/cgi-bin/musicu.fcg'

export type LyricLine = {
  /** Start time in seconds. */
  time: number
  text: string
}

type LyricResponse = {
  req_0?: {
    code?: number
    data?: {
      lyric?: string
    }
  }
}

/** Decode a base64 UTF-8 string (QQ returns lyrics encoded this way). */
function decodeBase64Utf8(input: string): string {
  const binary = atob(input.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder('utf-8').decode(bytes)
}

/**
 * Fetch the LRC text for a QQ Music songmid; resolves to '' when there is none.
 * Uses the same u.y.qq.com JSONP endpoint as the vkey lookup (the c.y.qq.com
 * lyric endpoint rejects requests that do not come from y.qq.com itself).
 */
export async function fetchLyrics(mid: string): Promise<string> {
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
      },
    },
    comm: { ct: 24, cv: 0 },
  }
  const res = await jsonp<LyricResponse>(
    `${LYRIC_API}?data=${encodeURIComponent(JSON.stringify(payload))}`,
  )
  const code = res?.req_0?.code ?? 0
  if (code !== 0) throw new Error(`lyric api error: ${code}`)
  const lyric = res?.req_0?.data?.lyric
  if (typeof lyric !== 'string' || !lyric) return ''
  // Usually base64; fall back to plain text if the API ever changes.
  return lyric.includes('[0') ? lyric : decodeBase64Utf8(lyric)
}

const TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g

/** Credit lines ("作词：…", "Lyrics by: …") are metadata, not lyrics. */
const CREDIT_RE =
  /^(作词|作曲|编曲|填词|制作|监制|出品|发行|混音|母带|录音|和声|配唱|吉他|贝斯|鼓|键盘|弦乐|钢琴|人声|演唱|原唱|词|曲|企划|统筹|宣发|策划|封面|经纪|艺人|宣传|营销|推广|版权|文案|设计|导演|拍摄|剪辑|调色|特效|鸣谢|感谢|音乐|OP|SP|ISRC)[^:：]{0,6}[:：]/i
const EN_CREDIT_RE =
  /^(lyrics?|words|composed|composer|producer|produced|arranged?|arranger|written|mixing|mixed|mastering|mastered|recorded|recording|engineer(?:ed|ing)?|vocals?|guitar|bass|drums?|keys?|piano|strings|executive producer|music)\b[^:：]{0,30}[:：]/i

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
    if (!text || CREDIT_RE.test(text) || EN_CREDIT_RE.test(text)) continue
    for (const time of stamps) lines.push({ time, text })
  }
  lines.sort((a, b) => a.time - b.time)
  // Drop exact duplicates (repeated tags are common in exported LRC files).
  return lines.filter((line, i) => {
    const prev = lines[i - 1]
    return !prev || prev.time !== line.time || prev.text !== line.text
  })
}
