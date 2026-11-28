import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
} from 'lucide-react'
import LiveOscilloscope from '../instruments/LiveOscilloscope'

/* ══════════════════════════════════════════════════════════════════════
   声音 · 旁白
   ──────────────────────────────────────────────────────────────────────
   一整条旁白摊在左边：波形、六句、每句能单独听、能单独改。
   右边是这一条的身世：谁在配、用过哪几版、要花多少、上一遍的结果。
   界面文字只说日常的话——「点一句就能改」「改过 2 段，重读它们」。
   状态走 props，动作走 actions；本文件只用本地 useState 兜住演示值。
   ══════════════════════════════════════════════════════════════════════ */

/* ── 类型 ─────────────────────────────────────────────────────────── */

export type NarrationLine = {
  id: string
  /** 从第几秒开始；不写就按前一句接下去 */
  at?: number
  /** 这一句说多久，秒 */
  dur: number
  /** 这一句的字 */
  text: string
  /** 放回第几镜；不写就按顺序 */
  shot?: number
  /** 改过、还没重读 */
  edited?: boolean
}

export type NarrationTake = {
  id: string
  /** 旁白 v2 */
  label: string
  /** 沉稳男声 */
  voice: string
  /** 1.1 倍速 */
  speed: number
  /** 整条多长，秒 */
  dur: number
  /** 一句小注：为什么留它 */
  note?: string
  /** 采用中 */
  adopted?: boolean
}

export type NarrationJob = {
  /** 在配什么 */
  label: string
  /** 0–100 */
  progress: number
  /** 还剩多久 */
  left?: string
}

export type NarrationReceipt = {
  /** 旁白 0:31 */
  title: string
  /** 6 段 · 已放回稿子 */
  meta: string
  /** 今天 21:14 · 第 2 版 */
  note?: string
}

export type NarrationState = {
  /** 《下班后 30 秒复习法》 */
  projectTitle?: string
  /** 自媒体工作台 */
  sourceDesk?: string
  /** 抖音视频 */
  sourceKind?: string
  /** 沉稳男声 */
  voiceName?: string
  /** 1.1 */
  speed?: number
  lines?: NarrationLine[]
  takes?: NarrationTake[]
  /** 现在用的是哪一版 take.id */
  takeId?: string
  job?: NarrationJob | null
  receipt?: NarrationReceipt | null
  /** 价格自己定就传，不传按字数算 */
  price?: number
  /** 打开时从第几秒开始，默认 11.8（第三句） */
  startAt?: number
  /** 打开就播，默认播 */
  autoplay?: boolean
}

export type NarrationActions = {
  /** 播到某一秒 */
  onSeek?: (seconds: number) => void
  /** 开始 / 停下 */
  onPlaying?: (playing: boolean) => void
  /** 单独听一句 */
  onPlayLine?: (id: string) => void
  /** 改了一句 */
  onEditLine?: (id: string, text: string) => void
  /** 重读改过的那几段 */
  onReread?: (ids: string[]) => void
  /** 换个版本 */
  onAdoptTake?: (id: string) => void
  /** 先听一版 */
  onPreviewTake?: (id: string) => void
}

export type NarrationProps = {
  state?: NarrationState | null
  actions?: NarrationActions | null
}

/* ── 演示数据 ─────────────────────────────────────────────────────── */

const LINES: NarrationLine[] = [
  {
    id: 'l1',
    dur: 4.2,
    text: '下班铃一响，包里那点东西又原样带回家。',
    shot: 1,
  },
  {
    id: 'l2',
    dur: 5.4,
    text: '先别急着摊开一整晚，只留三十秒给自己。',
    shot: 1,
  },
  {
    id: 'l3',
    dur: 4.6,
    text: '把今天最难的那道题，讲给一个不在场的人听。',
    shot: 2,
    edited: true,
  },
  {
    id: 'l4',
    dur: 5.2,
    text: '讲不顺的地方，就是你其实没弄懂的地方。',
    shot: 3,
  },
  {
    id: 'l5',
    dur: 6.0,
    text: '合上书。明早醒来先想一遍，想不起来再翻。',
    shot: 4,
    edited: true,
  },
  {
    id: 'l6',
    dur: 5.6,
    text: '三十秒而已，够你把这一天收好。',
    shot: 4,
  },
]

export const NARRATION_TAKES: NarrationTake[] = [
  {
    id: 'v1',
    label: '旁白 v1',
    voice: '沉稳男声',
    speed: 1,
    dur: 31.4,
    note: '头两句慢了半拍',
  },
  {
    id: 'v2',
    label: '旁白 v2',
    voice: '沉稳男声',
    speed: 1.1,
    dur: 31,
    note: '语速提了一点，气口更顺',
    adopted: true,
  },
  {
    id: 'v3',
    label: '旁白 v3',
    voice: '温柔女声',
    speed: 1,
    dur: 30.2,
    note: '换个声音试试',
  },
]

const JOB: NarrationJob = { label: '在配旁白', progress: 62, left: '还剩 12 秒' }

const RECEIPT: NarrationReceipt = {
  title: '旁白 0:31',
  meta: '6 段 · 已放回稿子',
  note: '今天 21:14 · 第 2 版 · 沉稳男声',
}

/* ── 小工具 ───────────────────────────────────────────────────────── */

const pad = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0')

/** 0:31 */
const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${pad(s % 60)}`
}

/** 4.2 秒 */
const secs = (v: number) => `${v.toFixed(1)} 秒`

/** 字数按说出来的字算：标点、空格不算钱 */
const PUNCT = /[\s，。、：；·…—–“”‘’「」『』（）《》〈〉！？!?,.;:'"()\-]/g
const charsOf = (t: string) => t.replace(PUNCT, '').length

const money = (n: number) => `¥${n.toFixed(2)}`

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/** 每一句自己的小波形：同一句永远长一个样 */
function barsFor(seed: string, n: number): number[] {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0
    const base = 0.26 + ((h >>> 9) % 1000) / 1000 * 0.74
    // 句头句尾收一点，像人开口和收口
    const u = i / (n - 1)
    const edge = Math.min(1, 0.45 + Math.sin(Math.PI * u) * 0.8)
    out.push(clamp(base * edge, 0.14, 1))
  }
  return out
}

/** 这一句走到了多少：0～1；没有时长的句子按走完算 */
function portion(l: NarrationLine, t: number): number {
  if (l.dur <= 0) return t >= l.at! ? 1 : 0
  if (t >= l.at! + l.dur) return 1
  if (t <= l.at!) return 0
  return (t - l.at!) / l.dur
}

/** 按顺序把每句的起点算出来 */
function withStarts(lines: NarrationLine[]): NarrationLine[] {
  let at = 0
  return lines.map((l) => {
    const start = typeof l.at === 'number' && Number.isFinite(l.at) ? Math.max(0, l.at) : at
    at = start + Math.max(0, l.dur)
    return { ...l, at: start }
  })
}

/**
 * 切页不丢：改过的字、标过的「改过」、采用中的那一版，
 * 都放在组件外面这一份里；换页回来还是原样。
 * 只管一个声音台，所以一份就够。
 */
type NarrationMemory = {
  texts: Record<string, string>
  edited: string[] | null
  takeId: string | null
  redoNote: string | null
}

const memory: NarrationMemory = { texts: {}, edited: null, takeId: null, redoNote: null }

/* ── 页 ───────────────────────────────────────────────────────────── */

export default function Narration({ state, actions }: NarrationProps) {
  const s = state || {}
  const a = actions || {}

  // 传了 state 就以 state 为准：没有句子、没有版本时如实空着，不拿演示内容顶替。
  const lines = useMemo(
    () => withStarts(state ? s.lines || [] : LINES),
    [state, s.lines],
  )
  const takes = useMemo(() => (state ? s.takes || [] : NARRATION_TAKES), [state, s.takes])

  const total = useMemo(
    () => lines.reduce((end, l) => Math.max(end, l.at! + l.dur), 0),
    [lines],
  )

  const projectTitle = s.projectTitle ?? '下班后 30 秒复习法'
  // null 就是「独立音频」，不套一篇不存在的稿子
  const sourceDesk = state && 'sourceDesk' in s ? s.sourceDesk ?? null : '自媒体工作台'
  const sourceKind = s.sourceKind ?? '抖音视频'

  /* ── 改字 ─────────────────────────────────────────────────────── */

  const [texts, setTexts] = useState<Record<string, string>>(() => ({ ...memory.texts }))
  const [edited, setEdited] = useState<Set<string>>(() =>
    memory.edited
      ? new Set(memory.edited)
      : new Set(lines.filter((l) => l.edited).map((l) => l.id)),
  )
  const [redoNote, setRedoNote] = useState<string | null>(memory.redoNote)

  useEffect(() => {
    memory.texts = texts
    memory.edited = [...edited]
    memory.redoNote = redoNote
  }, [texts, edited, redoNote])
  const redoTimer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (redoTimer.current) window.clearTimeout(redoTimer.current)
    },
    [],
  )

  const textOf = (l: NarrationLine) => texts[l.id] ?? l.text

  const commitLine = (l: NarrationLine, el: HTMLElement) => {
    const next = (el.textContent || '').replace(/\s+/g, ' ').trim()
    if (!next) {
      // 改空了就当没改过，把原来的字放回去
      el.textContent = textOf(l)
      return
    }
    if (next === l.text) {
      setTexts((prev) => {
        if (!(l.id in prev)) return prev
        const copy = { ...prev }
        delete copy[l.id]
        return copy
      })
      setEdited((prev) => {
        if (!prev.has(l.id)) return prev
        const copy = new Set(prev)
        copy.delete(l.id)
        return copy
      })
      return
    }
    setTexts((prev) => ({ ...prev, [l.id]: next }))
    setEdited((prev) => (prev.has(l.id) ? prev : new Set(prev).add(l.id)))
    a.onEditLine?.(l.id, next)
  }

  const revertLine = (l: NarrationLine) => {
    setTexts((prev) => {
      const copy = { ...prev }
      delete copy[l.id]
      return copy
    })
    setEdited((prev) => {
      const copy = new Set(prev)
      copy.delete(l.id)
      return copy
    })
    a.onEditLine?.(l.id, l.text)
  }

  const editedIds = useMemo(
    () => lines.filter((l) => edited.has(l.id)).map((l) => l.id),
    [lines, edited],
  )
  const editedChars = useMemo(
    () =>
      lines
        .filter((l) => edited.has(l.id))
        .reduce((n, l) => n + charsOf(textOf(l)), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, edited, texts],
  )

  /* ── 播放 ─────────────────────────────────────────────────────── */

  const startAt = clamp(s.startAt ?? 11.8, 0, total || 0)
  const [progress, setProgress] = useState(() => (total > 0 ? startAt / total : 0))
  const [playing, setPlaying] = useState(s.autoplay ?? true)
  const tRef = useRef(startAt)
  const stopAtRef = useRef<number | null>(null)
  const totalRef = useRef(total)
  totalRef.current = total

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    let carried = 0
    const loop = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      carried += dt
      if (carried >= 1 / 30) {
        const step = carried
        carried = 0
        const tot = totalRef.current || 1
        let t = tRef.current + step
        let done = false
        const stop = stopAtRef.current
        if (stop !== null && t >= stop) {
          t = stop
          stopAtRef.current = null
          done = true
        }
        if (t >= tot) {
          t = tot
          done = true
        }
        tRef.current = t
        setProgress(clamp(t / tot, 0, 1))
        if (done) {
          setPlaying(false)
          return
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  const now = progress * total
  const activeIndex = useMemo(() => {
    let idx = 0
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].at! <= now + 0.001) idx = i
    }
    return idx
  }, [lines, now])

  const seekTo = useCallback(
    (sec: number, until: number | null = null) => {
      const t = clamp(sec, 0, totalRef.current || 1)
      tRef.current = t
      stopAtRef.current = until
      setProgress(totalRef.current > 0 ? t / totalRef.current : 0)
    },
    [],
  )

  const toggleAll = () => {
    if (playing) {
      setPlaying(false)
      a.onPlaying?.(false)
      return
    }
    stopAtRef.current = null
    if (tRef.current >= (totalRef.current || 1) - 0.05) seekTo(0)
    setPlaying(true)
    a.onPlaying?.(true)
  }

  const playLine = (i: number) => {
    const l = lines[i]
    const isActive = i === activeIndex
    if (isActive && playing) {
      setPlaying(false)
      a.onPlaying?.(false)
      return
    }
    seekTo(l.at!, l.at! + l.dur)
    setPlaying(true)
    a.onPlaying?.(true)
    a.onPlayLine?.(l.id)
  }

  const onSeek = (ratio: number) => {
    const t = ratio * total
    seekTo(t)
    a.onSeek?.(t)
  }

  /* ── 版本 ─────────────────────────────────────────────────────── */

  const [takeId, setTakeId] = useState(
    () =>
      memory.takeId ??
      s.takeId ??
      takes.find((t) => t.adopted)?.id ??
      takes[0]?.id ??
      '',
  )
  useEffect(() => {
    memory.takeId = takeId
  }, [takeId])

  /** 页头上的音色、语速跟着「采用中」的那一版走，不是死读 props */
  const currentTake = takes.find((t) => t.id === takeId) ?? takes.find((t) => t.adopted) ?? takes[0]
  const voiceName = currentTake?.voice ?? s.voiceName ?? '沉稳男声'
  const speed = currentTake?.speed ?? s.speed ?? 1.1
  const [previewId, setPreviewId] = useState<string | null>(null)
  /** 逐句改字 / 提词：两种看法，同一段旁白 */
  const [mode, setMode] = useState<'lines' | 'prompt'>('lines')
  const previewTimer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (previewTimer.current) window.clearTimeout(previewTimer.current)
    },
    [],
  )

  const previewTake = (id: string) => {
    setPreviewId(id)
    a.onPreviewTake?.(id)
    if (previewTimer.current) window.clearTimeout(previewTimer.current)
    previewTimer.current = window.setTimeout(() => setPreviewId(null), 2600)
  }

  const adoptTake = (id: string) => {
    setTakeId(id)
    a.onAdoptTake?.(id)
  }

  /* ── 报价 ─────────────────────────────────────────────────────── */

  const chars = useMemo(
    () => lines.reduce((n, l) => n + charsOf(textOf(l)), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, texts],
  )
  const price = state && s.price === null ? null : s.price ?? Math.round(chars * 0.032 * 100) / 100
  const eta = Math.max(10, Math.round(total * 1.3))

  const job = s.job === undefined ? JOB : s.job
  /** 回执跟着采用中的那一版：第几版、什么声音，都从 takeId 里取 */
  const takeNo = Math.max(1, takes.findIndex((t) => t.id === currentTake?.id) + 1)
  const receipt =
    s.receipt === undefined
      ? {
          ...RECEIPT,
          note: `今天 21:14 · 第 ${takeNo} 版 · ${voiceName}`,
        }
      : s.receipt

  /* ── 样子 ─────────────────────────────────────────────────────── */

  return (
    <div className="nar-page scroll-thin h-full overflow-y-auto bg-paper px-5 py-4" data-testid="narration-page">
      <style>{STYLE}</style>

      <div className="flex flex-wrap items-start gap-5">
        {/* ── 左：整条旁白 ─────────────────────────────────────── */}
        <div className="flex min-w-[340px] flex-1 flex-col gap-3">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="nar-source" data-testid="narration-source">
                <span className="nar-dot" aria-hidden="true" />
                {sourceDesk ? (
                  <span>
                    挂在 {sourceDesk}《{projectTitle}》· {sourceKind}
                  </span>
                ) : (
                  <span>独立音频 · {lines.length} 段</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1 rounded-full border border-[var(--stage-c-line)] p-[2px]" data-testid="narration-mode">
              {([['lines', '逐句'], ['prompt', '提词']] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  data-testid={`narration-mode-${k}`}
                  onClick={() => setMode(k)}
                  className="rounded-full px-2.5 py-[3px] text-[11px] transition"
                  style={{
                    background: mode === k ? 'var(--stage-c-accent-soft)' : 'transparent',
                    color: mode === k ? 'var(--stage-c-accent)' : 'var(--stage-c-ink-3)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="nar-meta" data-testid="narration-meta">
              <span>
                音色 <b>{voiceName}</b>
              </span>
              <i aria-hidden="true" />
              <span>
                语速 <b className="num">{speed.toFixed(1)} 倍</b>
              </span>
              <i aria-hidden="true" />
              <span>
                共 <b className="num">{clock(total)}</b>
              </span>
              <i aria-hidden="true" />
              <span>
                <b className="num">{lines.length}</b> 段
              </span>
            </div>
          </header>

          {/* 波形 */}
          <section className="nar-wave" data-testid="narration-wave">
            <LiveOscilloscope
              playing={playing}
              progress={progress}
              onSeek={onSeek}
              duration={total}
              height={108}
              label="整段旁白"
            />

            {/* 六句在这条时间里各占多长 */}
            <div className="nar-strip" role="group" aria-label="六句的位置">
              {lines.map((l, i) => {
                const span = total > 0 ? l.dur / total : 1 / lines.length
                const local = portion(l, now)
                return (
                  <button
                    key={l.id}
                    type="button"
                    className="nar-cell"
                    data-active={i === activeIndex}
                    style={{ flexGrow: Math.max(span, 0.04) }}
                    onClick={() => playLine(i)}
                    title={`第 ${i + 1} 句 · ${clock(l.at!)}`}
                  >
                    <span className="nar-cell-fill" style={{ width: `${local * 100}%` }} />
                    <span className="nar-cell-n num">{pad(i + 1)}</span>
                  </button>
                )
              })}
            </div>

            <div className="nar-transport">
              <button
                type="button"
                className="nar-play"
                onClick={toggleAll}
                aria-label={playing ? '暂停' : '从头听'}
                data-testid="narration-play"
              >
                {playing ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <span className="nar-time num">
                {clock(now)} / {clock(total)}
              </span>
              <span className="nar-now">
                第 {activeIndex + 1} 句 · 第 {lines[activeIndex]?.shot ?? activeIndex + 1} 镜
              </span>
            </div>
          </section>

          {/* 改过几段，要不要重读 */}
          <AnimatePresence initial={false}>
            {editedIds.length > 0 && (
              <motion.div
                key="redo"
                className="nar-redo"
                data-testid="narration-redo"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
              >
                <span className="nar-redo-t">
                  改过 {editedIds.length} 段
                </span>
                <span className="nar-redo-s">
                  <span className="num">{money(Math.round(editedChars * 0.032 * 100) / 100)}</span> · 约{' '}
                  <span className="num">{Math.max(10, Math.round(editedChars * 0.18))}</span> 秒
                </span>
                <button
                  type="button"
                  className="nar-btn nar-btn-main"
                  data-testid="narration-reread"
                  onClick={() => {
                    a.onReread?.(editedIds)
                    setRedoNote(`已经排上，正在重读这 ${editedIds.length} 段`)
                    if (redoTimer.current) window.clearTimeout(redoTimer.current)
                    redoTimer.current = window.setTimeout(
                      () => setRedoNote(null),
                      4200,
                    )
                  }}
                >
                  <RotateCcw size={13} />
                  重读它们
                </button>
              </motion.div>
            )}
          </AnimatePresence>
          {redoNote && (
            <div className="nar-toast" role="status">
              <Loader2 size={12} className="nar-spin" />
              {redoNote}
            </div>
          )}

          {/* 提词：字放大，跟着读 */}
          {mode === 'prompt' && (
            <section
              data-testid="narration-prompter"
              className="rounded-instrument border border-line bg-surface px-6 py-4"
            >
              <div className="flex items-center justify-between text-[10.5px] text-ink-3">
                <span>
                  第 {activeIndex + 1} 句 / 共 {lines.length} 句 · 第{' '}
                  {lines[activeIndex]?.shot ?? activeIndex + 1} 镜
                </span>
                <span className="num">
                  {clock(lines[activeIndex]?.at ?? 0)} · {secs(lines[activeIndex]?.dur ?? 0)}
                </span>
              </div>

              <p className="mt-3 min-h-[44px] text-center text-[13px] leading-relaxed text-ink-3">
                {lines[activeIndex - 1] ? textOf(lines[activeIndex - 1]) : '（开头）'}
              </p>

              <p
                className="mx-auto mt-1.5 max-w-[440px] text-center font-serif text-[26px] leading-[1.45] text-ink"
                data-testid="narration-prompter-line"
              >
                {lines[activeIndex] ? textOf(lines[activeIndex]) : ''}
              </p>

              <p className="mx-auto mt-2 max-w-[440px] text-center text-[13px] leading-relaxed text-ink-3">
                {lines[activeIndex + 1] ? textOf(lines[activeIndex + 1]) : '（结尾）'}
              </p>

              <div className="mx-auto mt-4 h-[3px] w-full max-w-[440px] overflow-hidden rounded-full bg-[var(--stage-c-soft)]">
                <span
                  className="block h-full rounded-full transition-[width] duration-200"
                  style={{
                    width: `${clamp((portion(lines[activeIndex] ?? lines[0], now) || 0) * 100, 0, 100)}%`,
                    background: 'var(--stage-c-accent)',
                  }}
                />
              </div>

              <div className="mt-3 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => playLine(Math.max(0, activeIndex - 1))}
                  disabled={activeIndex === 0}
                  className="rounded-full border border-line px-3 py-1 text-[11.5px] text-ink-2 disabled:opacity-40"
                >
                  上一句
                </button>
                <button
                  type="button"
                  data-testid="narration-prompter-next"
                  onClick={() => playLine(Math.min(lines.length - 1, activeIndex + 1))}
                  className="rounded-full bg-[var(--stage-c-accent)] px-3.5 py-1 text-[11.5px] text-white"
                >
                  下一句
                </button>
              </div>
            </section>
          )}

          {/* 逐句 */}
          {mode === 'lines' && (
          <section className="nar-lines" data-testid="narration-lines">
            <div className="nar-lines-head">
              <span className="nar-lines-tip">点一句就能改</span>
            </div>

            <ol className="nar-list">
              {lines.map((l, i) => {
                const isActive = i === activeIndex
                const isEdited = edited.has(l.id)
                const local = portion(l, now)
                const bars = barsFor(l.id + (textOf(l) ? 'x' : ''), 30)
                return (
                  <li
                    key={l.id}
                    className="nar-row"
                    data-active={isActive}
                    data-edited={isEdited}
                    data-testid={`narration-line-${l.id}`}
                    onClick={(e) => {
                      const el = e.target as HTMLElement
                      if (el.closest('button')) return
                      // 点字是去改，也把播放头挪到这一句；点别处就整句听
                      if (el.closest('.nar-row-text')) {
                        seekTo(l.at!, null)
                        a.onSeek?.(l.at!)
                        return
                      }
                      playLine(i)
                    }}
                  >
                    <button
                      type="button"
                      className="nar-row-play"
                      onClick={() => playLine(i)}
                      aria-label={`听第 ${i + 1} 句`}
                      data-testid={`narration-play-${l.id}`}
                    >
                      {isActive && playing ? <Pause size={12} /> : <Play size={12} />}
                    </button>

                    <span className="nar-row-n num">{pad(i + 1)}</span>

                    <div className="nar-row-body">
                      <div className="nar-row-top">
                        <div
                          className="nar-row-text"
                          contentEditable
                          suppressContentEditableWarning
                          spellCheck={false}
                          role="textbox"
                          aria-label={`第 ${i + 1} 句的台词`}
                          data-testid={`narration-text-${l.id}`}
                          onBlur={(e) => commitLine(l, e.currentTarget)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.currentTarget.textContent = textOf(l)
                              e.currentTarget.blur()
                            }
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault()
                              e.currentTarget.blur()
                            }
                          }}
                        >
                          {textOf(l)}
                        </div>

                        <div className="nar-row-facts">
                          <span className="num">{clock(l.at!)}</span>
                          <span className="num">{secs(l.dur)}</span>
                          <span>第 {l.shot ?? i + 1} 镜</span>
                          {isEdited && (
                            <>
                              <span className="nar-tag">改过</span>
                              <button
                                type="button"
                                className="nar-undo"
                                onClick={() => revertLine(l)}
                                title="退回原来的字"
                              >
                                退回
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="nar-bars" aria-hidden="true">
                        {bars.map((v, bi) => {
                          const filled = bi / bars.length < local
                          return (
                            <i
                              key={bi}
                              data-on={filled}
                              style={{ height: `${Math.round(3 + v * 11)}px` }}
                            />
                          )
                        })}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ol>
          </section>
          )}
        </div>

        {/* ── 右：这一条的身世 ─────────────────────────────────── */}
        <aside className="flex w-[318px] shrink-0 flex-col gap-3 max-md:w-full">
          {/* 后台行 */}
          {job && (
            <div className="nar-card nar-job" data-testid="narration-job">
              <div className="nar-job-top">
                <Loader2 size={13} className="nar-spin" />
                <b>{job.label}</b>
                <span className="num">{Math.round(job.progress)}%</span>
              </div>
              <div className="nar-job-bar" aria-hidden="true">
                <i style={{ width: `${clamp(job.progress, 0, 100)}%` }} />
              </div>
              <p>
                {job.left}。可以继续说话，配好了我放回稿子。
              </p>
            </div>
          )}

          {/* 版本 */}
          <section className="nar-card" data-testid="narration-takes">
            <div className="nar-card-head">
              <span>整段旁白</span>
            </div>

            <ul className="nar-takes">
              {takes.map((t) => {
                const adopted = t.id === takeId
                const previewing = t.id === previewId
                return (
                  <li
                    key={t.id}
                    className="nar-take"
                    data-adopted={adopted}
                    data-testid={`narration-take-${t.id}`}
                  >
                    <button
                      type="button"
                      className="nar-row-play"
                      onClick={() => previewTake(t.id)}
                      aria-label={`听${t.label}`}
                      data-testid={`narration-preview-${t.id}`}
                    >
                      {previewing ? <Volume2 size={12} /> : <Play size={12} />}
                    </button>
                    <div className="nar-take-body">
                      <div className="nar-take-top">
                        <span className="nar-take-name">{t.label}</span>
                        {adopted && (
                          <span className="nar-on" data-testid={`narration-adopted-${t.id}`}>
                            采用中
                          </span>
                        )}
                      </div>
                      <div className="nar-take-meta">
                        <span>{t.voice}</span>
                        <span className="num">{t.speed.toFixed(1)} 倍</span>
                        <span className="num">{clock(t.dur)}</span>
                        {previewing && <span className="nar-listening">在听</span>}
                      </div>
                      {t.note && <div className="nar-take-note">{t.note}</div>}
                    </div>
                    {!adopted && (
                      <button
                        type="button"
                        className="nar-adopt"
                        onClick={() => adoptTake(t.id)}
                        data-testid={`narration-adopt-${t.id}`}
                      >
                        改用这版
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>

          {/* 报价 */}
          <section className="nar-card" data-testid="narration-quote">
            <div className="nar-card-head">
              <span>报价</span>
            </div>
            <div className="nar-price">
              {price == null ? <b>在对话里报价</b> : <b className="num">{money(price)}</b>}
            </div>
            <dl className="nar-rows">
              <div>
                <dt>字数</dt>
                <dd className="num">{chars}</dd>
              </div>
              <div>
                <dt>用时</dt>
                <dd className="num">约 {eta} 秒</dd>
              </div>
              <div>
                <dt>重读</dt>
                <dd className="num">{price == null ? '只算改过的段' : `${money(Math.round(chars * 0.01 * 100) / 100)} / 段`}</dd>
              </div>
            </dl>
          </section>

          {/* 完成回执 */}
          {receipt && (
            <div className="nar-card nar-receipt" data-testid="narration-receipt">
              <span className="nar-check" aria-hidden="true">
                <Check size={13} strokeWidth={2.6} />
              </span>
              <div className="min-w-0">
                <b className="num">{receipt.title}</b>
                <p>{receipt.meta}</p>
                {receipt.note && <small>{receipt.note}</small>}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

/* ── 样式 ─────────────────────────────────────────────────────────── */

const STYLE = `
.nar-page { color: var(--stage-c-ink); }
.nar-source { display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  margin-top: 3px; font-size: 11.5px; color: var(--stage-c-ink-3); }
.nar-dot { width: 5px; height: 5px; border-radius: 999px; background: var(--stage-c-accent);
  opacity: .7; flex: none; }
.nar-meta { display: flex; align-items: center; gap: 9px; padding: 5px 10px;
  border: 1px solid var(--stage-c-line); border-radius: 999px; background: var(--stage-c-surface);
  font-size: 11.5px; color: var(--stage-c-ink-3); white-space: nowrap;
  box-shadow: var(--stage-sh-flat, 0 1px 2px rgb(0 0 0 / .03)); }
.nar-meta b { font-weight: 600; color: var(--stage-c-ink); font-variant-numeric: tabular-nums; }
.nar-meta i { width: 1px; height: 9px; background: var(--stage-c-line-2); display: block; }

.nar-wave { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 9px;
  border: 1px solid var(--stage-c-line); border-radius: 14px; background: var(--stage-c-surface);
  box-shadow: var(--stage-sh-flat, 0 1px 2px rgb(0 0 0 / .03)); }

.nar-strip { display: flex; gap: 3px; height: 19px; }
.nar-cell { position: relative; flex-basis: 0; min-width: 26px; padding: 0;
  border-radius: 5px; border: 1px solid var(--stage-c-line); background: var(--stage-c-soft);
  cursor: pointer; overflow: hidden; transition: border-color var(--stage-dur-quick) var(--stage-ease-out-expo); }
.nar-cell:hover { border-color: var(--stage-c-line-2); }
.nar-cell[data-active='true'] { border-color: var(--stage-c-accent); }
.nar-cell-fill { position: absolute; inset: 0 auto 0 0; background: var(--stage-c-accent);
  opacity: .16; transition: width 120ms linear; }
.nar-cell[data-active='true'] .nar-cell-fill { opacity: .3; }
.nar-cell-n { position: relative; font: 9.5px var(--stage-mono); color: var(--stage-c-ink-3);
  font-variant-numeric: tabular-nums; }
.nar-cell[data-active='true'] .nar-cell-n { color: var(--stage-c-accent); font-weight: 600; }

.nar-transport { display: flex; align-items: center; gap: 9px; }
.nar-play { width: 26px; height: 26px; border-radius: 999px; border: 1px solid var(--stage-c-line);
  background: var(--stage-c-surface); color: var(--stage-c-ink); display: inline-flex;
  align-items: center; justify-content: center; cursor: pointer; flex: none; }
.nar-play:hover { border-color: var(--stage-c-accent); color: var(--stage-c-accent); }
.nar-time { font-size: 11px; color: var(--stage-c-ink-2); font-variant-numeric: tabular-nums; }
.nar-now { font-size: 11px; color: var(--stage-c-ink-2); }

.nar-redo { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px;
  padding: 8px 10px 8px 12px; border-radius: 12px;
  border: 1px solid var(--stage-c-accent); background: var(--stage-c-accent-soft); }
.nar-redo-t { font-size: 12.5px; font-weight: 600; color: var(--stage-c-accent); }
.nar-redo-s { font-size: 11px; color: var(--stage-c-ink-2); }
.nar-btn { display: inline-flex; align-items: center; gap: 5px; height: 26px;
  padding: 0 10px; border-radius: 8px; font-size: 11.5px; cursor: pointer;
  border: 1px solid var(--stage-c-line-2); background: var(--stage-c-surface); color: var(--stage-c-ink); }
.nar-btn-main { margin-left: auto; border-color: var(--stage-c-accent); background: var(--stage-c-accent);
  color: #fff; font-weight: 500; }
.nar-btn-main:hover { filter: brightness(1.06); }
.nar-toast { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start;
  padding: 5px 9px; border-radius: 8px; background: var(--stage-c-soft);
  font-size: 11px; color: var(--stage-c-ink-2); }

.nar-lines { border: 1px solid var(--stage-c-line); border-radius: 14px; background: var(--stage-c-surface);
  padding: 8px 6px 4px; box-shadow: var(--stage-sh-flat, 0 1px 2px rgb(0 0 0 / .03)); }
.nar-lines-head { display: flex; align-items: baseline; gap: 8px; padding: 0 8px 6px;
  font-size: 11px; color: var(--stage-c-ink-3); }
.nar-lines-head b { color: var(--stage-c-ink-2); font-weight: 600; }
.nar-lines-tip { margin-left: auto; }
.nar-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }

.nar-row { display: flex; align-items: flex-start; gap: 8px; padding: 5px 8px 5px;
  border-radius: 9px; border: 1px solid transparent; transition: background var(--stage-dur-quick); }
.nar-row:hover { background: var(--stage-c-soft); }
.nar-row[data-active='true'] { background: var(--stage-c-accent-soft); border-color: var(--stage-c-accent-line, var(--stage-c-line-2)); }
.nar-row-play { width: 22px; height: 22px; margin-top: 2px; flex: none; border-radius: 999px;
  border: 1px solid var(--stage-c-line); background: var(--stage-c-surface); color: var(--stage-c-ink-2);
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; }
.nar-row-play:hover, .nar-row[data-active='true'] .nar-row-play {
  border-color: var(--stage-c-accent); color: var(--stage-c-accent); }
.nar-row-n { width: 16px; flex: none; margin-top: 4px; font: 9.5px var(--stage-mono);
  color: var(--stage-c-ink-3); font-variant-numeric: tabular-nums; }
.nar-row-body { flex: 1; min-width: 0; }
.nar-row-top { display: flex; align-items: flex-start; gap: 10px; }
.nar-row-text { flex: 1; min-width: 0; font-family: var(--stage-serif); font-size: 13.5px;
  line-height: 1.72; color: var(--stage-c-ink); outline: none; border-radius: 5px;
  padding: 0 3px; margin: 0 -3px; cursor: text; }
.nar-row-text:hover { background: color-mix(in srgb, var(--stage-c-ink) 4%, transparent); }
.nar-row-text:focus { background: var(--stage-c-surface); box-shadow: inset 0 -1px 0 var(--stage-c-accent);
  outline: none; }
.nar-row[data-edited='true'] .nar-row-text { box-shadow: inset 2px 0 0 var(--stage-c-accent-soft); }
.nar-row-facts { display: flex; align-items: center; gap: 7px; flex: none; padding-top: 5px;
  font-size: 9.5px; color: var(--stage-c-ink-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.nar-tag { padding: 1px 5px; border-radius: 999px; background: var(--stage-c-accent-soft);
  color: var(--stage-c-accent); font-size: 9px; }
.nar-undo { border: 0; background: none; padding: 0; font-size: 9.5px; color: var(--stage-c-ink-3);
  cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.nar-undo:hover { color: var(--stage-c-ink); }
.nar-bars { display: flex; align-items: flex-end; gap: 3px; height: 15px; margin-top: 1px;
  opacity: .85; }
.nar-bars i { flex: 1; border-radius: 1px; background: var(--stage-c-line-2); min-height: 2px;
  opacity: .75; }
.nar-bars i[data-on='true'] { background: var(--stage-c-accent); opacity: .42; }

.nar-card { border: 1px solid var(--stage-c-line); border-radius: 14px; background: var(--stage-c-surface);
  padding: 10px 11px; box-shadow: var(--stage-sh-flat, 0 1px 2px rgb(0 0 0 / .03)); }
.nar-card-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 7px; }
.nar-card-head > span:first-child { font-size: 11.5px; font-weight: 600; color: var(--stage-c-ink-2); }

.nar-job { border-color: var(--stage-c-accent-line, var(--stage-c-line-2)); background: var(--stage-c-accent-soft); }
.nar-job-top { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--stage-c-ink-2); }
.nar-job-top b { color: var(--stage-c-ink); font-weight: 600; }
.nar-job-top span { margin-left: auto; font-size: 11px; color: var(--stage-c-ink-2); font-variant-numeric: tabular-nums; }
.nar-job-bar { height: 3px; border-radius: 999px; background: var(--stage-c-line);
  overflow: hidden; margin: 7px 0 6px; }
.nar-job-bar i { display: block; height: 100%; background: var(--stage-c-accent); border-radius: 999px;
  transition: width 240ms var(--stage-ease-out-expo); }
.nar-job p { font-size: 10.5px; line-height: 1.6; color: var(--stage-c-ink-3); }
.nar-spin { animation: nar-spin 1.1s linear infinite; }
@keyframes nar-spin { to { transform: rotate(360deg); } }

.nar-takes { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.nar-take { display: flex; align-items: flex-start; gap: 7px; padding: 6px 6px;
  border-radius: 9px; border: 1px solid transparent; }
.nar-take:hover { background: var(--stage-c-soft); }
.nar-take[data-adopted='true'] { background: var(--stage-c-accent-soft); border-color: var(--stage-c-accent-line, var(--stage-c-line-2)); }
.nar-take .nar-row-play { margin-top: 1px; width: 21px; height: 21px; }
.nar-take-body { flex: 1; min-width: 0; }
.nar-take-top { display: flex; align-items: center; gap: 6px; }
.nar-take-name { font-size: 12px; font-weight: 500; color: var(--stage-c-ink); }
.nar-on { padding: 1px 6px; border-radius: 999px; border: 1px solid var(--stage-c-accent);
  color: var(--stage-c-accent); font-size: 9px; background: var(--stage-c-surface); }
.nar-take-meta { display: flex; align-items: center; gap: 7px; margin-top: 1px;
  font-size: 9.5px; color: var(--stage-c-ink-3); font-variant-numeric: tabular-nums; }
.nar-listening { color: var(--stage-c-accent); }
.nar-take-note { margin-top: 1px; font-size: 9.5px; color: var(--stage-c-ink-3); }
.nar-adopt { flex: none; align-self: center; border: 1px solid var(--stage-c-line-2);
  background: var(--stage-c-surface); color: var(--stage-c-ink-2); border-radius: 7px;
  font-size: 10px; padding: 3px 7px; cursor: pointer; white-space: nowrap; }
.nar-adopt:hover { border-color: var(--stage-c-accent); color: var(--stage-c-accent); }

.nar-price { display: flex; align-items: baseline; gap: 8px; }
.nar-price b { font-size: 21px; letter-spacing: -.01em; color: var(--stage-c-ink);
  font-variant-numeric: tabular-nums; font-weight: 600; }
.nar-price span { font-size: 10px; color: var(--stage-c-ink-3); }
.nar-rows { margin: 6px 0 0; display: flex; flex-direction: column; gap: 3px; }
.nar-rows > div { display: flex; align-items: baseline; justify-content: space-between; }
.nar-rows dt { font-size: 10.5px; color: var(--stage-c-ink-3); }
.nar-rows dd { margin: 0; font-size: 11px; color: var(--stage-c-ink-2); font-variant-numeric: tabular-nums; }

.nar-receipt { display: flex; align-items: flex-start; gap: 8px; }
.nar-check { width: 20px; height: 20px; flex: none; border-radius: 999px;
  background: var(--stage-c-accent); color: #fff; display: inline-flex; align-items: center;
  justify-content: center; margin-top: 1px; }
.nar-receipt b { font-size: 12.5px; font-weight: 600; color: var(--stage-c-ink);
  font-variant-numeric: tabular-nums; }
.nar-receipt p { margin-top: 1px; font-size: 11px; color: var(--stage-c-ink-2); }
.nar-receipt small { display: block; margin-top: 2px; font-size: 9.5px; color: var(--stage-c-ink-3); }

@media (prefers-reduced-motion: reduce) {
  .nar-spin { animation: none; }
}
`
