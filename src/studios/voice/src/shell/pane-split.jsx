// 多个插件共享，原样复制。
/**
 * 对话区和右侧画布之间的那道分割线：按住能左右拉。
 *
 * 宽度写在 frame 的 `--md-chat-width` 上（百分比）。各台的 CSS 取它：
 *   flex: 0 0 clamp(320px, var(--md-chat-width, 44%), calc(100% - 320px - var(--md-pane-gap, 5px)));
 * 于是两边各留 320px，中间那条线拉到头也不会把一边挤没。
 * 位置按百分比记在 localStorage，窗口变宽变窄时两边一起按比例走。
 *
 * 分割条本身是 frame 的 flex 子项，5px 宽的抓手、正中一条 1px 的线 —— 比压在
 * 画布底下那条 1px 的假线好点中，也不会被两边的滚动容器盖住。
 */
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react'

/** 两边各自至少留这么多。 */
export const PANE_MIN = 320
export const PANE_DEFAULT = 44

/** 百分比落在 [min 宽, 总宽 - min 宽] 之间，返回一个可用的百分比。 */
export function clampPercent(percent, width, min = PANE_MIN, fallback = PANE_DEFAULT, gap = 0) {
  const value = Number(percent)
  if (!Number.isFinite(value) || !Number.isFinite(width) || width <= 0) {
    return Number.isFinite(value) && value > 0 ? value : fallback
  }
  const { least, most } = paneLimits(width, min, gap)
  return (Math.max(least, Math.min(most, (value / 100) * width)) / width) * 100
}

/** 抓手能落在的像素区间：两边各 min，中间那条线自己也占几像素，窄到放不下时对半分。 */
export function paneLimits(width, min = PANE_MIN, gap = 0) {
  const half = Math.max(0, width) / 2
  const least = Math.min(min, half)
  return { least, most: Math.max(least, width - least - Math.max(0, gap)) }
}

/** 拖动时鼠标的位移换算成新的宽度（px），夹在两边的最小宽度里。 */
export function dragWidth({ startPercent, startX, clientX, width, min = PANE_MIN, gap = 0 }) {
  const { least, most } = paneLimits(width, min, gap)
  const px = (width * startPercent) / 100 + (clientX - startX)
  return Math.max(least, Math.min(most, px))
}

function readPercent(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (raw !== null) {
      const value = Number(raw)
      if (Number.isFinite(value) && value > 0) return value
    }
  } catch {}
  return fallback
}

/**
 * @param opts.key      存储用的名字，每台插件各一个
 * @param opts.initial  第一次打开时的宽度（百分比）
 * @param opts.min      两侧各自的最小宽度（px）
 */
export function usePaneSplit({ key, initial = PANE_DEFAULT, min = PANE_MIN }) {
  const [width, setWidth] = useState(() => readPercent(key, initial))
  const latest = useRef(width)
  const update = useCallback((value, persist = false) => {
    if (!Number.isFinite(value) || value <= 0) return
    latest.current = value
    setWidth(value)
    if (persist) {
      try { localStorage.setItem(key, String(Math.round(value * 10) / 10)) } catch {}
    }
  }, [key])
  return { width, latest, update, min }
}

const KEY_STEP = 2
const KEY_STEP_BIG = 8

/**
 * 分割条。frame 是外层两栏容器的 ref；split 来自 usePaneSplit。
 */
export function PaneDivider({ frame, split, label = '调整对话区和右侧的宽度' }) {
  const drag = useRef(null)
  const node = useRef(null)
  const [moving, setMoving] = useState(false)
  const min = split.min ?? PANE_MIN

  // 宽度写进 frame：两栏 CSS 都读这个变量，切换会话也不用重算。
  useLayoutEffect(() => {
    const el = frame.current
    if (el?.style?.setProperty) el.style.setProperty('--md-chat-width', `${split.width}%`)
  }, [frame, split.width])

  const finish = () => {
    if (!drag.current) return
    drag.current = null
    setMoving(false)
    split.update(split.latest.current, true)
  }

  // 分割条自己占的那几像素也算进去，右手才真的留得住 320px。
  const gap = () => node.current?.getBoundingClientRect?.().width || 0

  const percentAt = () => {
    const box = frame.current?.getBoundingClientRect?.().width || 0
    const { least, most } = paneLimits(box, min, gap())
    return {
      min: box > 0 ? (least / box) * 100 : 20,
      max: box > 0 ? (most / box) * 100 : 80,
    }
  }

  /** 键盘一格：把当前宽度挪 step 个百分点，再夹回两边的最小宽度。 */
  const nudge = (step) => {
    const box = frame.current?.getBoundingClientRect?.().width || 0
    if (!box) return
    const { least, most } = paneLimits(box, min, gap())
    const next = Math.max(least, Math.min(most, (split.latest.current / 100) * box + (step / 100) * box))
    split.update((next / box) * 100, true)
  }

  const range = percentAt()

  return <div ref={node} className="md-pane-divider" role="separator" tabIndex={0}
    aria-label={label} aria-orientation="vertical"
    aria-valuemin={Math.round(range.min)} aria-valuemax={Math.round(range.max)}
    aria-valuenow={Math.round(split.width)} aria-valuetext={`对话区 ${Math.round(split.width)}%`}
    data-moving={moving || undefined}
    onPointerDown={(e) => {
      if (e.button !== 0 || !e.isPrimary) return
      const box = frame.current?.getBoundingClientRect?.()
      if (!box?.width) return
      drag.current = { x: e.clientX, width: box.width, start: split.latest.current, gap: gap() }
      e.currentTarget.setPointerCapture?.(e.pointerId)
      e.preventDefault()
      // 鼠标点过不留焦点：分割线拖完还是那条安静的线，键盘用 Tab 才进得来。
      setMoving(true)
    }}
    onPointerMove={(e) => {
      const from = drag.current
      if (!from || !e.isPrimary) return
      const px = dragWidth({ startPercent: from.start, startX: from.x, clientX: e.clientX, width: from.width, min, gap: from.gap })
      split.update((px / from.width) * 100)
    }}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onDoubleClick={() => {
      const box = frame.current?.getBoundingClientRect?.().width || 0
      split.update(box ? clampPercent(PANE_DEFAULT, box, min, PANE_DEFAULT, gap()) : PANE_DEFAULT, true)
    }}
    onKeyDown={(e) => {
      const step = e.shiftKey ? KEY_STEP_BIG : KEY_STEP
      if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(-step) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(step) }
      else if (e.key === 'Home') { e.preventDefault(); split.update(range.min, true) }
      else if (e.key === 'End') { e.preventDefault(); split.update(range.max, true) }
    }} />
}
