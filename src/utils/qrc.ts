/**
 * QQ Music QRC (word-timed lyric) decoder.
 *
 * `GetPlayLyricInfo` with `qrc: 1` returns `data.lyric` as hex ciphertext:
 * hex -> 8-byte ECB blocks through D(K3) / E(K2) / D(K1) of a DES-family block
 * cipher -> zlib inflate -> UTF-8 (BOM optional) -> XML-wrapped word lyric.
 *
 * The cipher keeps the standard DES tables (S-boxes, E, P, schedule) but reads
 * the key as two little-endian 32-bit words and uses its own PC-2 indexing.
 * Only the decryption direction is implemented here.
 */

export type QrcWord = {
  /** Text covered by this timing tag (may hold several characters / spaces). */
  text: string
  /** Absolute start time in seconds. */
  start: number
  /** Absolute end time in seconds. */
  end: number
}

export type QrcLine = {
  time: number
  duration: number
  text: string
  words: QrcWord[]
}

type RoundKey = { hi: number; lo: number }

const KEY_K1 = new TextEncoder().encode('!@#)(*$%')
const KEY_K2 = new TextEncoder().encode('123ZXC!@')
const KEY_K3 = new TextEncoder().encode('!@#)(NHL')

const S_BOXES: readonly (readonly number[])[] = [
  [
    14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
    0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
    4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
    15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13,
  ],
  [
    15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
    3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1, 10, 6, 9, 11, 5,
    0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
    13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9,
  ],
  [
    10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
    13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
    13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
    1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12,
  ],
  [
    7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
    13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
    10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
    3, 15, 0, 6, 10, 10, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14,
  ],
  [
    2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
    14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
    4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
    11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3,
  ],
  [
    12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
    10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
    9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
    4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13,
  ],
  [
    4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
    13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
    1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
    6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12,
  ],
  [
    13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
    1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
    7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
    2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11,
  ],
]

/** DES expansion box, 1-based bit positions. */
const E_BITS = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
]

/** DES P box, 1-based. */
const P_BITS = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19,
  13, 30, 6, 22, 11, 4, 25,
]

const PC1_C = [
  56, 48, 40, 32, 24, 16, 8, 0, 57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2,
  59, 51, 43, 35,
]
const PC1_D = [
  62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 60, 52, 44, 36, 28, 20, 12, 4,
  27, 19, 11, 3,
]
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1]

/** Zero-based PC-2; values below 28 address the C half, the rest the D half. */
const PC2 = [
  13, 16, 10, 23, 0, 4, 2, 27, 14, 5, 20, 9, 22, 18, 11, 3, 25, 7, 15, 6, 26, 19, 12, 1,
  40, 51, 30, 36, 46, 54, 29, 39, 50, 44, 32, 47, 43, 48, 38, 55, 33, 52, 45, 41, 49, 35, 28,
  31,
]

const IP_BITS = [
  34, 42, 50, 58, 2, 10, 18, 26, 36, 44, 52, 60, 4, 12, 20, 28, 38, 46, 54, 62, 6, 14, 22, 30,
  40, 48, 56, 64, 8, 16, 24, 32, 33, 41, 49, 57, 1, 9, 17, 25, 35, 43, 51, 59, 3, 11, 19, 27,
  37, 45, 53, 61, 5, 13, 21, 29, 39, 47, 55, 63, 7, 15, 23, 31,
]

const INV_IP_BITS = [
  37, 5, 45, 13, 53, 21, 61, 29, 38, 6, 46, 14, 54, 22, 62, 30, 39, 7, 47, 15, 55, 23, 63, 31,
  40, 8, 48, 16, 56, 24, 64, 32, 33, 1, 41, 9, 49, 17, 57, 25, 34, 2, 42, 10, 50, 18, 58, 26,
  35, 3, 43, 11, 51, 19, 59, 27, 36, 4, 44, 12, 52, 20, 60, 28,
]

/** The key's virtual bit stream: two little-endian words read MSB-first. */
function keyBit(key: Uint8Array, pos: number): number {
  const word = pos >>> 5
  const bit = pos & 31
  return (key[word * 4 + 3 - (bit >>> 3)] >>> (7 - (bit & 7))) & 1
}

function rotl28(v: number, n: number): number {
  const m = v & 0xfffffff0
  return (((m << n) | (m >>> (28 - n))) & 0xfffffff0) >>> 0
}

function makeRoundKeys(key: Uint8Array, decrypt: boolean): RoundKey[] {
  let c = 0
  let d = 0
  for (let i = 0; i < 28; i++) {
    if (keyBit(key, PC1_C[i])) c |= 1 << (27 - i)
    if (keyBit(key, PC1_D[i])) d |= 1 << (27 - i)
  }
  c = (c << 4) >>> 0
  d = (d << 4) >>> 0

  const keys: RoundKey[] = new Array(16)
  for (let round = 0; round < 16; round++) {
    c = rotl28(c, SHIFTS[round])
    d = rotl28(d, SHIFTS[round])
    let hi = 0
    let lo = 0
    for (let k = 0; k < 48; k++) {
      const p = PC2[k]
      const bit = p < 28 ? (c >>> (31 - p)) & 1 : (d >>> (31 - (p - 27))) & 1
      if (bit) {
        if (k < 24) hi |= 1 << (23 - k)
        else lo |= 1 << (47 - k)
      }
    }
    keys[decrypt ? 15 - round : round] = { hi: hi >>> 0, lo: lo >>> 0 }
  }
  return keys
}

/** Combined S-box + P permutation lookup, indexed per 6-bit group. */
const SP: Uint32Array[] = S_BOXES.map((box, g) => {
  const table = new Uint32Array(64)
  for (let six = 0; six < 64; six++) {
    const row = ((six & 0x20) >>> 4) | (six & 1)
    const col = (six >>> 1) & 0xf
    const input = (box[row * 16 + col] << (28 - g * 4)) >>> 0
    let out = 0
    for (let i = 0; i < 32; i++) {
      if ((input >>> (32 - P_BITS[i])) & 1) out |= 1 << (31 - i)
    }
    table[six] = out >>> 0
  }
  return table
})

function feistel(r: number, key: RoundKey): number {
  let hi = 0
  let lo = 0
  for (let i = 0; i < 24; i++) {
    if ((r >>> (32 - E_BITS[i])) & 1) hi |= 1 << (23 - i)
    if ((r >>> (32 - E_BITS[i + 24])) & 1) lo |= 1 << (23 - i)
  }
  hi = (hi ^ key.hi) >>> 0
  lo = (lo ^ key.lo) >>> 0
  return (
    (SP[0][(hi >>> 18) & 0x3f] |
      SP[1][(hi >>> 12) & 0x3f] |
      SP[2][(hi >>> 6) & 0x3f] |
      SP[3][hi & 0x3f] |
      SP[4][(lo >>> 18) & 0x3f] |
      SP[5][(lo >>> 12) & 0x3f] |
      SP[6][(lo >>> 6) & 0x3f] |
      SP[7][lo & 0x3f]) >>>
    0
  )
}

function blockBit(hi: number, lo: number, pos1: number): number {
  return pos1 <= 32 ? (hi >>> (32 - pos1)) & 1 : (lo >>> (64 - pos1)) & 1
}

function cryptBlock(src: Uint8Array, srcOff: number, dst: Uint8Array, dstOff: number, keys: RoundKey[]) {
  let hi = 0
  let lo = 0
  for (let i = 0; i < 4; i++) hi = ((hi << 8) | src[srcOff + i]) >>> 0
  for (let i = 0; i < 4; i++) lo = ((lo << 8) | src[srcOff + 4 + i]) >>> 0

  let L = 0
  let R = 0
  for (let i = 0; i < 64; i++) {
    if (blockBit(hi, lo, IP_BITS[i])) {
      if (i < 32) L |= 1 << (31 - i)
      else R |= 1 << (63 - i)
    }
  }

  for (let round = 0; round < 15; round++) {
    const prevR = R
    R = (L ^ feistel(R, keys[round])) >>> 0
    L = prevR
  }
  L = (L ^ feistel(R, keys[15])) >>> 0

  let outHi = 0
  let outLo = 0
  for (let i = 0; i < 64; i++) {
    if (blockBit(L, R, INV_IP_BITS[i])) {
      if (i < 32) outHi |= 1 << (31 - i)
      else outLo |= 1 << (63 - i)
    }
  }
  dst[dstOff] = (outHi >>> 24) & 0xff
  dst[dstOff + 1] = (outHi >>> 16) & 0xff
  dst[dstOff + 2] = (outHi >>> 8) & 0xff
  dst[dstOff + 3] = outHi & 0xff
  dst[dstOff + 4] = (outLo >>> 24) & 0xff
  dst[dstOff + 5] = (outLo >>> 16) & 0xff
  dst[dstOff + 6] = (outLo >>> 8) & 0xff
  dst[dstOff + 7] = outLo & 0xff
}

async function inflateZlib(bytes: Uint8Array): Promise<Uint8Array> {
  const Stream = (globalThis as { DecompressionStream?: typeof DecompressionStream })
    .DecompressionStream
  if (!Stream) throw new Error('qrc: DecompressionStream unavailable')
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new Stream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Decrypt one `data.lyric` hex payload into raw (still zlib-compressed) bytes. */
export function decryptQrcBytes(hex: string): Uint8Array {
  const clean = hex.trim()
  if (!clean || clean.length % 16 !== 0) throw new Error('qrc: bad cipher length')
  const size = clean.length / 2
  const enc = new Uint8Array(size)
  for (let i = 0; i < size; i++) {
    const byte = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
    if (Number.isNaN(byte)) throw new Error('qrc: bad hex')
    enc[i] = byte
  }

  const k3 = makeRoundKeys(KEY_K3, true)
  const k2 = makeRoundKeys(KEY_K2, false)
  const k1 = makeRoundKeys(KEY_K1, true)
  const a = new Uint8Array(8)
  const b = new Uint8Array(8)
  const plain = new Uint8Array(size)
  for (let off = 0; off < size; off += 8) {
    cryptBlock(enc, off, a, 0, k3)
    cryptBlock(a, 0, b, 0, k2)
    cryptBlock(b, 0, plain, off, k1)
  }
  return plain
}

/** Decrypt one `data.lyric` hex payload into the QRC XML/plaintext document. */
export async function decryptQrcHex(hex: string): Promise<string> {
  const bytes = decryptQrcBytes(hex)
  let raw: Uint8Array
  try {
    raw = await inflateZlib(bytes)
  } catch (err) {
    // The ciphertext is padded to 8-byte AES-like blocks, so the zlib stream
    // can be followed by trailing junk that some inflaters reject.
    let end = bytes.length
    while (end > 0 && bytes[end - 1] === 0) end -= 1
    if (end === 0 || end === bytes.length) throw err
    raw = await inflateZlib(bytes.subarray(0, end))
  }
  const skip = raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf ? 3 : 0
  return new TextDecoder('utf-8').decode(raw.subarray(skip))
}

function unescapeXml(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] !== '#') return named[body] ?? whole
    const code =
      body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10)
    return Number.isFinite(code) ? String.fromCodePoint(code) : whole
  })
}

/**
 * Parse the decrypted QRC document into timed lines and word segments.
 * Every `(startMs,durMs)` tag applies to the text right before it.
 */
export function parseQrc(document: string): QrcLine[] {
  const match = /LyricContent="([\s\S]*?)"/.exec(document)
  const body = unescapeXml(match ? match[1] : document)
  const lines: QrcLine[] = []
  const lineRe = /^\[(\d+),(\d+)\](.*)$/
  const tagRe = /\((\d+),(\d+)\)/g

  for (const rawLine of body.split(/\r?\n/)) {
    const row = rawLine.trim()
    if (!row) continue
    const m = lineRe.exec(row)
    if (!m) continue
    const startMs = Number(m[1])
    const durMs = Number(m[2])
    if (!Number.isFinite(startMs) || !Number.isFinite(durMs)) continue

    const content = m[3]
    const words: QrcWord[] = []
    let plain = ''
    let cursor = 0
    let lastEnd = startMs
    tagRe.lastIndex = 0
    let tag: RegExpExecArray | null
    while ((tag = tagRe.exec(content)) !== null) {
      const text = content.slice(cursor, tag.index)
      const tagStart = Number(tag[1])
      const tagDur = Number(tag[2])
      plain += text
      if (text) {
        words.push({
          text,
          start: tagStart / 1000,
          end: (tagStart + tagDur) / 1000,
        })
      }
      cursor = tag.index + tag[0].length
      if (tagStart + tagDur > lastEnd) lastEnd = tagStart + tagDur
    }
    const tail = content.slice(cursor)
    plain += tail
    if (tail) {
      const lineEnd = Math.max(startMs + durMs, lastEnd)
      words.push({
        text: tail,
        start: Math.max(startMs, lastEnd) / 1000,
        end: lineEnd / 1000,
      })
    }

    const text = plain.replace(/\u0000/g, '').trim()
    if (!text) continue
    lines.push({ time: startMs / 1000, duration: durMs / 1000, text, words })
  }
  return lines
}
