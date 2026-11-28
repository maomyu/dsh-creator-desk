import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'

/* ══════════════════════════════════════════════════════════════════════
   声音波形 · LiveOscilloscope
   ──────────────────────────────────────────────────────────────────────
   多层谐波带在 Canvas 上流动。播放 30fps，待机 11fps；
   尺寸由 ResizeObserver 缓存，rAF 里不碰 getBoundingClientRect。
   点一下或按住拖动 → onSeek(ratio)，波形随进度走，跟听见的那句话对得上。
   界面文字只写日常说法（「波形」「点一下从那里听」），仪器黑话只留在文件名里。
   ══════════════════════════════════════════════════════════════════════ */

export interface LiveOscilloscopeProps {
  /** 正在播放，决定动画帧率与提示文字 */
  playing: boolean
  /** 播放进度，0～1 */
  progress: number
  /** 点击或拖动到某处，ratio 为 0～1 */
  onSeek: (ratio: number) => void
  /** 主色，可传 var(--stage-c-accent)、#3264d2 或 rgb() */
  accent?: string
  /** 总时长（秒），有就在右上角显示 0:12 / 0:31 */
  duration?: number
  /** 组件高度，默认 176 */
  height?: number
  /** 标题文字，默认「声音波形」 */
  label?: string
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

const fmt = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const s = Math.round(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/* 把任意 CSS 颜色（含 var()）解析成 [r,g,b]。
   探测节点挂在组件自己身上，var(--stage-c-accent) 才会按当前工作台解析。 */
function resolveColor(raw: string, host: HTMLElement | null): [number, number, number] {
  let rgb: [number, number, number] = [50, 100, 210]
  const key = raw.trim()
  if (!host || !key) return rgb
  const probe = document.createElement('span')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText =
    'position:absolute;left:-9999px;top:0;width:0;height:0;pointer-events:none;opacity:0'
  probe.style.color = key
  host.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  host.removeChild(probe)
  const nums = resolved.match(/(\d+(?:\.\d+)?)/g)
  if (nums && nums.length >= 3) {
    rgb = [Number(nums[0]), Number(nums[1]), Number(nums[2])]
  }
  return rgb
}

const rgba = (c: [number, number, number], a: number) =>
  `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`

/* 一段一段的呼吸感：波形不是均匀的正弦，像有人真的在说话 */
function envelope(u: number, t: number) {
  const a = Math.sin(u * 21 + 0.6 + Math.sin(t * 0.5 + u * 4) * 1.4)
  const b = Math.sin(u * 8.5 - t * 0.7 + 1.7)
  return 0.22 + 0.78 * Math.abs(a * 0.6 + b * 0.4)
}

interface Layer {
  f: number
  v: number
  a: number
  lw: number
  ph: number
}

const LAYERS: Layer[] = [
  { f: 5.4, v: 1.6, a: 0.86, lw: 1.6, ph: 0 },
  { f: 9.3, v: -1.05, a: 0.4, lw: 1.0, ph: 1.9 },
  { f: 3.1, v: 0.78, a: 0.3, lw: 1.0, ph: 3.4 },
  { f: 14.6, v: 2.3, a: 0.2, lw: 0.8, ph: 5.1 },
]

function waveY(x: number, w: number, mid: number, amp: number, t: number, layer: Layer) {
  const u = x / w
  const env = envelope(u, t)
  const main = Math.sin(u * Math.PI * 2 * layer.f + t * layer.v + layer.ph)
  const detail = Math.sin(u * Math.PI * 2 * layer.f * 2.6 - t * layer.v * 0.6 + layer.ph * 0.4)
  return mid + main * amp * 0.56 * env + detail * amp * 0.17 * envelope(u + 0.13, t)
}

function drawWave(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  progress: number,
  rgb: [number, number, number],
) {
  ctx.clearRect(0, 0, w, h)
  const mid = h / 2
  const amp = h * 0.34
  const p = clamp01(progress)
  const px = Math.min(w - 1, Math.max(1, w * p))

  // 底：一层很浅的主色空气
  const bg = ctx.createLinearGradient(0, 0, 0, h)
  bg.addColorStop(0, rgba(rgb, 0.1))
  bg.addColorStop(0.55, rgba(rgb, 0.035))
  bg.addColorStop(1, rgba(rgb, 0.075))
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  // 竖线：四等分，像尺，但不扎眼
  ctx.lineWidth = 1
  ctx.strokeStyle = rgba(rgb, 0.13)
  for (let i = 1; i < 4; i++) {
    const x = Math.round((w * i) / 4) + 0.5
    ctx.beginPath()
    ctx.moveTo(x, h * 0.18)
    ctx.lineTo(x, h * 0.82)
    ctx.stroke()
  }
  // 中线
  ctx.strokeStyle = rgba(rgb, 0.2)
  ctx.beginPath()
  ctx.moveTo(0, mid + 0.5)
  ctx.lineTo(w, mid + 0.5)
  ctx.stroke()

  // 已听过的部分垫一层很淡的底
  ctx.fillStyle = rgba(rgb, 0.06)
  ctx.fillRect(0, 0, px, h)

  const strokeLayers = (clipRight: number, boost: number) => {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, clipRight, h)
    ctx.clip()
    for (const layer of LAYERS) {
      ctx.beginPath()
      ctx.moveTo(0, waveY(0, w, mid, amp, t, layer))
      for (let x = 2; x <= w; x += 2) {
        ctx.lineTo(x, waveY(x, w, mid, amp, t, layer))
      }
      ctx.lineWidth = layer.lw
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.strokeStyle = rgba(rgb, Math.min(1, layer.a * boost))
      ctx.stroke()
    }
    ctx.restore()
  }

  // 未听过：压暗一点；听过的：提亮
  strokeLayers(w, 0.5)
  strokeLayers(px, 1)

  // 播放头
  const glow = ctx.createLinearGradient(px - 16, 0, px + 16, 0)
  glow.addColorStop(0, rgba(rgb, 0))
  glow.addColorStop(0.5, rgba(rgb, 0.16))
  glow.addColorStop(1, rgba(rgb, 0))
  ctx.fillStyle = glow
  ctx.fillRect(px - 16, 0, 32, h)

  ctx.strokeStyle = rgba(rgb, 0.85)
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(px, h * 0.1)
  ctx.lineTo(px, h * 0.9)
  ctx.stroke()

  ctx.fillStyle = rgba(rgb, 0.95)
  ctx.beginPath()
  ctx.arc(px, mid, 3, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  ctx.lineWidth = 1
  ctx.stroke()
}

const STYLE = `
.osc { display: flex; flex-direction: column; gap: 8px; width: 100%; }
.osc-head { display: flex; align-items: baseline; gap: 8px; }
.osc-title { font-size: 12px; font-weight: 600; letter-spacing: .02em; color: var(--stage-c-ink-2); }
.osc-state { font-size: 11px; color: var(--stage-c-ink-3); }
.osc-state[data-on='true'] { color: var(--stage-c-accent); }
.osc-time { margin-left: auto; font-size: 11.5px; color: var(--stage-c-ink-3); font-variant-numeric: tabular-nums; }
.osc-frame { position: relative; width: 100%; border-radius: 12px; overflow: hidden;
  border: 1px solid var(--stage-c-line); background: var(--stage-c-surface); box-shadow: var(--stage-sh-flat); }
.osc-frame:focus-visible { outline: 2px solid var(--stage-c-accent); outline-offset: 2px; }
.osc-canvas { display: block; width: 100%; height: 100%; cursor: pointer; touch-action: none; }
.osc-hint { font-size: 11px; color: var(--stage-c-ink-3); }
.osc-hint b { font-weight: 600; color: var(--stage-c-ink-2); }
`

export default function LiveOscilloscope({
  playing,
  progress,
  onSeek,
  accent,
  duration,
  height = 176,
  label = '声音波形',
}: LiveOscilloscopeProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const rectRef = useRef<{ left: number; width: number } | null>(null)
  const rgbRef = useRef<[number, number, number]>([50, 100, 210])
  const progressRef = useRef(clamp01(progress))
  const playingRef = useRef(playing)
  const dirtyRef = useRef(true)
  const dragRef = useRef(false)
  const onSeekRef = useRef(onSeek)
  const [dragging, setDragging] = useState(false)

  progressRef.current = clamp01(progress)
  playingRef.current = playing
  onSeekRef.current = onSeek

  // 主色：传了就用传的；没传就跟着宿主当前的 --c-accent 走
  const accentCss =
    typeof accent === 'string' && accent.trim() && accent.trim() !== 'var(--stage-c-accent)'
      ? accent.trim()
      : null
  const accentRef = accentCss ?? 'var(--stage-c-accent)'

  // 主色 + 主题变化时重新取色（var() 只有挂进文档才解析得出）
  useEffect(() => {
    const read = () => {
      rgbRef.current = resolveColor(accentRef, wrapRef.current)
      dirtyRef.current = true
    }
    read()
    const mo = new MutationObserver(read)
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-wb'],
    })
    return () => mo.disconnect()
  }, [accentRef])

  // 尺寸只在这里量，缓存下来给 rAF 用
  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return

    const measure = () => {
      const box = wrap.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.max(1, Math.round(box.width))
      const h = Math.max(1, Math.round(box.height))
      sizeRef.current = { w, h, dpr }
      rectRef.current = { left: box.left, width: box.width }
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      dirtyRef.current = true
    }

    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(wrap)
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [])

  // 画：播放 30fps，待机 11fps；减少动态时只在需要时画一帧
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    let last = 0
    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick)
      const fps = playingRef.current ? 30 : 11
      const span = 1000 / fps
      if (ts - last < span - 1 && !dirtyRef.current) return
      if (reduced && !dirtyRef.current) return
      last = ts
      dirtyRef.current = false
      const { w, h, dpr } = sizeRef.current
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawWave(ctx, w, h, reduced ? 0 : ts / 1000, progressRef.current, rgbRef.current)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  // 进度变化时补一帧（待机时也要跟手）
  useEffect(() => {
    dirtyRef.current = true
  }, [progress])

  const seekAt = useCallback((clientX: number) => {
    const el = canvasRef.current
    if (!el) return
    const box = el.getBoundingClientRect()
    if (box.width <= 0) return
    rectRef.current = { left: box.left, width: box.width }
    onSeekRef.current(clamp01((clientX - box.left) / box.width))
  }, [])

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 合成事件或某些输入设备没有捕获，拖拽照常进行 */
    }
    dragRef.current = true
    setDragging(true)
    seekAt(e.clientX)
  }

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return
    seekAt(e.clientX)
  }

  const endDrag = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return
    dragRef.current = false
    setDragging(false)
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      /* 同上，没有捕获就不用释放 */
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const step = e.shiftKey ? 0.05 : 0.01
    const p = clamp01(progressRef.current)
    let next: number | null = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = clamp01(p + step)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = clamp01(p - step)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = 1
    if (next !== null) {
      e.preventDefault()
      onSeekRef.current(next)
    }
  }

  const total = typeof duration === 'number' && Number.isFinite(duration) ? duration : null
  const elapsed = total !== null ? total * clamp01(progress) : null
  const pct = Math.round(clamp01(progress) * 100)

  return (
    <div
      className="osc"
      style={accentCss ? ({ ['--stage-c-accent' as string]: accentCss } as CSSProperties) : undefined}
      data-testid="live-oscilloscope"
    >
      <style>{STYLE}</style>
      <div className="osc-head">
        <span className="osc-title">{label}</span>
        <span className="osc-state" data-on={playing}>
          {playing ? '播放中' : '暂停'}
        </span>
        {total !== null && (
          <span className="osc-time num" aria-live="off">
            {fmt(elapsed ?? 0)} / {fmt(total)}
          </span>
        )}
      </div>
      <div className="osc-frame" ref={wrapRef} style={{ height }}>
        <canvas
          ref={canvasRef}
          className="osc-canvas"
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={
            total !== null ? `${fmt(elapsed ?? 0)} 处` : `百分之 ${pct}`
          }
          data-dragging={dragging || undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="osc-hint">
        <b>点一下</b>，从那个位置开始听；也可以按住左右拖。
      </div>
    </div>
  )
}
