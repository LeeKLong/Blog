import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { getAutoplay, setAutoplay, subscribeAutoplay } from '../utils/autoplay'
import { getLyricWind, setLyricWind, subscribeLyricWind } from '../utils/lyricWind'
import {
  getLyricSize,
  LYRIC_SIZE_MAX,
  LYRIC_SIZE_MIN,
  LYRIC_SIZE_STEP,
  setLyricSize,
  subscribeLyricSize,
} from '../utils/lyricSize'
import {
  BG_THEMES,
  getBgTheme,
  setBgTheme,
  subscribeBgTheme,
} from '../utils/bgTheme'
import Select from './Select'

/** Top-right "about" button that reveals where the artwork and fonts come from. */
export default function AboutButton() {
  const [open, setOpen] = useState(false)
  const [autoplay, setAutoplayLocal] = useState(getAutoplay)
  const [lyricWind, setLyricWindLocal] = useState(getLyricWind)
  const [lyricSize, setLyricSizeLocal] = useState(getLyricSize)
  const [bgTheme, setBgThemeLocal] = useState(getBgTheme)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => subscribeAutoplay(() => setAutoplayLocal(getAutoplay())), [])
  useEffect(() => subscribeLyricWind(() => setLyricWindLocal(getLyricWind())), [])
  useEffect(
    () => subscribeLyricSize(() => setLyricSizeLocal(getLyricSize())),
    [],
  )
  useEffect(() => subscribeBgTheme(() => setBgThemeLocal(getBgTheme())), [])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className="about-dock fixed top-5 right-5 z-30">
      <button
        type="button"
        className="liquid-glass about-button"
        aria-label="关于"
        title="关于"
        aria-expanded={open}
        aria-controls="about-panel"
        onClick={() => setOpen((v) => !v)}
      >
        <i className="ri-information-line" aria-hidden="true" />
      </button>

      {open && (
        <section id="about-panel" className="liquid-glass about-panel" aria-label="关于">
          <h2 className="about-title">关于</h2>
          <div className="about-option">
            <span id="autoplay-label">自动播放音乐</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoplay}
              aria-labelledby="autoplay-label"
              title="自动播放音乐"
              className="about-toggle"
              onClick={() => setAutoplay(!autoplay)}
            >
              <span className="about-toggle-knob" aria-hidden="true" />
            </button>
          </div>
          <div className="about-option">
            <span id="lyric-wind-label">逐字随风飘散</span>
            <button
              type="button"
              role="switch"
              aria-checked={lyricWind}
              aria-labelledby="lyric-wind-label"
              title="逐字随风飘散"
              className="about-toggle"
              onClick={() => setLyricWind(!lyricWind)}
            >
              <span className="about-toggle-knob" aria-hidden="true" />
            </button>
          </div>
          <div className="about-option about-slider-row">
            <div className="about-slider-head">
              <span id="lyric-size-label">歌词大小</span>
              <span className="about-slider-readout" aria-hidden="true">
                {lyricSize}%
              </span>
            </div>
            <div
              className="about-slider-wrap"
              style={{ '--fill': (lyricSize - LYRIC_SIZE_MIN) / (LYRIC_SIZE_MAX - LYRIC_SIZE_MIN) } as CSSProperties}
            >
              <div className="about-slider-rail" aria-hidden="true">
                <div className="about-slider-fill" />
              </div>
              <input
                type="range"
                className="about-slider"
                aria-labelledby="lyric-size-label"
                aria-valuetext={`${lyricSize}%`}
                title="拖动调整歌词大小"
                min={LYRIC_SIZE_MIN}
                max={LYRIC_SIZE_MAX}
                step={LYRIC_SIZE_STEP}
                value={lyricSize}
                onChange={(e) => setLyricSize(Number(e.target.value))}
              />
            </div>
          </div>
          {/* theme select */}
          <div className="about-option about-select-row">
            <span id="bg-theme-label">背景主题</span>
            <Select
              labelledBy="bg-theme-label"
              value={bgTheme}
              options={BG_THEMES}
              onChange={setBgTheme}
              title="切换背景主题"
            />
          </div>
          <p className="about-text">
            背景是 WebGL 实时渲染的渐变场景（共 7 种主题），来自{' '}
            <a
              className="about-link"
              href="https://gradientshub.com/gradient-generator/"
              target="_blank"
              rel="noreferrer noopener"
            >
              GradientsHub
            </a>
            ，着色器改编自{' '}
            <a
              className="about-link"
              href="https://github.com/kubai087/glasswork"
              target="_blank"
              rel="noreferrer noopener"
            >
              kubai087/glasswork
            </a>
            （MIT）。
          </p>
          <p className="about-text">
            字体：Cormorant Garamond、站酷小薇体（via fonts.loli.net）。
            <br />
            图标：Remix Icon、Simple Icons、Arcticons。
          </p>
        </section>
      )}
    </div>
  )
}
