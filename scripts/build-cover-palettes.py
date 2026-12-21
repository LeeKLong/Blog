"""Bleed a five-stop chrome palette from every track cover in the QQ playlist.

The covers live on y.gtimg.cn, which sends no CORS headers, so the browser cannot
read their pixels at runtime. Instead this script samples them ahead of time and
writes src/utils/coverPalettes.ts (mid -> palette). Re-run it whenever the
playlist changes:

    python scripts/build-cover-palettes.py

Requires Pillow. Cover art is cached under .workbuddy/tmp/covers.
"""

from __future__ import annotations

import colorsys
import concurrent.futures
import json
import os
import re
import urllib.request

from PIL import Image

PLAYLIST_API = 'https://api.i-meto.com/meting/api?server=tencent&type=playlist&id=3148556956'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, '.workbuddy', 'tmp', 'covers')
OUTPUT = os.path.join(ROOT, 'src', 'utils', 'coverPalettes.ts')


def fetch(url: str, timeout: int = 20) -> bytes:
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read()


def load_tracks() -> list[dict]:
    return json.loads(fetch(PLAYLIST_API).decode('utf-8'))


def fetch_cover(album_mid: str) -> None:
    path = os.path.join(CACHE, f'{album_mid}.jpg')
    if os.path.exists(path) and os.path.getsize(path) > 1000:
        return
    url = f'https://y.gtimg.cn/music/photo_new/T002R150x150M000{album_mid}.jpg'
    try:
        data = fetch(url)
        if len(data) > 1000:
            with open(path, 'wb') as f:
                f.write(data)
    except Exception:
        pass


def kmeans(pixels, k=8, iters=10):
    pts = sorted(pixels, key=lambda p: 0.3 * p[0] + 0.6 * p[1] + 0.1 * p[2])
    centers = [pts[int((i + 0.5) * len(pts) / k)][:3] for i in range(k)]
    for _ in range(iters):
        sums = [[0.0, 0.0, 0.0, 0] for _ in range(k)]
        for r, g, b in pts:
            best, bd = 0, 1e9
            for ci, (cr, cg, cb) in enumerate(centers):
                d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2
                if d < bd:
                    bd, best = d, ci
            s = sums[best]
            s[0] += r
            s[1] += g
            s[2] += b
            s[3] += 1
        for ci in range(k):
            if sums[ci][3]:
                centers[ci] = [sums[ci][0] / sums[ci][3], sums[ci][1] / sums[ci][3], sums[ci][2] / sums[ci][3]]
    counts = [0] * k
    for r, g, b in pts:
        best, bd = 0, 1e9
        for ci, (cr, cg, cb) in enumerate(centers):
            d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2
            if d < bd:
                bd, best = d, ci
        counts[best] += 1
    return centers, counts


def hexc(h: float, s: float, v: float) -> str:
    r, g, b = colorsys.hsv_to_rgb(h % 1.0, max(0.0, min(1.0, s)), max(0.0, min(1.0, v)))
    return '#%02x%02x%02x' % (round(r * 255), round(g * 255), round(b * 255))


def extract_palette(path: str) -> list[str]:
    im = Image.open(path).convert('RGB').resize((48, 48), Image.BILINEAR)
    pixels = list(im.getdata())
    clusters, counts = kmeans(pixels, 8)
    total = len(pixels)
    infos = []
    for (r, g, b), cnt in zip(clusters, counts):
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        infos.append({'h': h, 's': s, 'v': v, 'w': cnt / total})

    # Dominant colour, ignoring big white margins / dead black borders.
    cand = [i for i in infos if not (i['v'] > 0.93 and i['s'] < 0.10) and not (i['v'] < 0.07)]
    if not cand:
        cand = infos
    base = max(cand, key=lambda i: i['w'])

    # Most vivid significant colour becomes the glow / highlight tint.
    vivid = [i for i in infos if i['w'] >= 0.04 and i['v'] >= 0.22 and i['s'] >= 0.18]
    accent = max(vivid, key=lambda i: (i['w'] ** 0.4) * i['s'] * (0.45 + 0.55 * i['v'])) if vivid else base

    hb, sb, vb = base['h'], base['s'], base['v']
    ha, sa, va = accent['h'], accent['s'], accent['v']
    if sb < 0.06 and sa >= 0.18:
        hb, sb = ha, sa * 0.6

    # Keep the luminance structure of the original Chrome scene so the UI stays
    # readable, and only pull the hues/saturation toward the artwork.
    return [
        hexc(hb, min(0.68, 0.14 + 0.72 * sb), 0.085 + 0.035 * vb),
        hexc(hb, min(0.52, 0.10 + 0.62 * sb), 0.26 + 0.08 * vb),
        hexc(ha, min(0.46, 0.10 + 0.55 * sa), 0.84 + 0.06 * va),
        hexc(ha, min(0.80, 0.28 + 0.68 * sa), min(0.94, 0.68 + 0.22 * va)),
        hexc(ha, min(0.22, 0.06 + 0.16 * sa), 0.985),
    ]


def main() -> None:
    os.makedirs(CACHE, exist_ok=True)
    tracks = load_tracks()
    pairs = []
    for track in tracks:
        m_url = re.search(r'type=url&id=([A-Za-z0-9]+)', track.get('url') or '')
        m_pic = re.search(r'type=pic&id=([A-Za-z0-9]+)', track.get('pic') or '')
        if m_url and m_pic:
            pairs.append((m_url.group(1), m_pic.group(1)))

    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        list(pool.map(fetch_cover, {a for _, a in pairs}))

    palettes: dict[str, list[str]] = {}
    for song_mid, album_mid in pairs:
        path = os.path.join(CACHE, f'{album_mid}.jpg')
        if not os.path.exists(path):
            continue
        try:
            palettes[song_mid] = extract_palette(path)
        except Exception as err:
            print(f'skip {song_mid}: {err}')

    lines = [
        "import type { ChromePalette } from '../flow'",
        '',
        '/**',
        ' * Five-stop chrome palettes keyed by QQ song mid, bled from each track cover.',
        ' * Generated by scripts/build-cover-palettes.py — rerun after changing the playlist.',
        ' */',
        'export const COVER_PALETTES: Record<string, ChromePalette> = {',
    ]
    for song_mid, _album_mid in pairs:
        pal = palettes.get(song_mid)
        if pal:
            stops = ', '.join(f"'{c}'" for c in pal)
            lines.append(f"  {json.dumps(song_mid)}: [{stops}],")
    lines.append('}')
    lines.append('')
    with open(OUTPUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines))
    print(f'wrote {len(palettes)} palettes -> {OUTPUT}')


if __name__ == '__main__':
    main()
