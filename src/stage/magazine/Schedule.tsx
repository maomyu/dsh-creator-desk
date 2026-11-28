import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

/* ══════════════════════════════════════════════════════════════════════
   自媒体 · 排期
   ──────────────────────────────────────────────────────────────────────
   一周七列。卡片按住就能拖到别的日子，落下去的时刻就是新的发布时间；
   开着「对齐最热时段」时，顺带挪到那天人最多的钟点。
   底下一条很淡的曲线说这一周哪天人多——只是参考，不替人做决定。
   排期只提醒，不代发。
   ══════════════════════════════════════════════════════════════════════ */

export type ScheduleSlot = {
  id: string
  /** 标题，短的更好看 */
  title: string
  /** 周一 = 0 …… 周日 = 6；待排区用不到这个字段 */
  day?: number
  /** 发布时刻，24 小时制，例如 20:30 */
  time: string
  formLabel?: string
  /** 发到哪儿 */
  platform?: string
  /** ready = 已定稿；draft = 还没定稿；check = 待检查；published = 已经发了 */
  status?: 'ready' | 'draft' | 'check' | 'published'
  /** 过了发布时刻、还没标成发布：给一个「已发了」的按钮 */
  due?: boolean
}

export type ScheduleState = {
  /** 这一周的周一，ISO 日期，默认 2026-11-16 */
  weekStart?: string
  /** 今天，ISO 日期 */
  today?: string
  weekOffset?: number
  slots?: ScheduleSlot[]
  /** 还没排进周历的 */
  backlog?: ScheduleSlot[]
  /** 周一到周日的人多不多，0~1 */
  traffic?: number[]
  /** 每天人最多的钟点，24 小时制，可以是 20.5 */
  peaks?: number[]
}

type SaveResult = void | boolean | Promise<void | boolean>

export type ScheduleActions = {
  /** 改期 */
  reschedule?: (id: string, day: number, time: string) => SaveResult
  /** 从待排区排进周历 */
  place?: (id: string, day: number, time: string) => SaveResult
  /** 从周历上撤下来，放回待排 */
  unschedule?: (id: string) => SaveResult
  /** 到点的卡标成已发布（只记账，不代发） */
  markPublished?: (id: string) => void
  /** 排进日历（只生成提醒） */
  addToCalendar?: () => void
  /** 翻周 */
  shiftWeek?: (delta: number) => void
  /** 回到本周 */
  thisWeek?: () => void
  /** 待排的卡：给一个挑日期和时间的入口（ScheduleButton 挂在这里，不再闲置） */
  arrange?: (slot: ScheduleSlot) => ReactNode
}

export type ScheduleProps = {
  compact?: boolean
  state?: ScheduleState
  actions?: ScheduleActions
}

const DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const DAY_SHORT = ['一', '二', '三', '四', '五', '六', '日']

const STATUS_TEXT: Record<NonNullable<ScheduleSlot['status']>, string> = {
  ready: '已定稿',
  draft: '还没定稿',
  check: '待检查',
  published: '已发布',
}

/* ── 日期小工具 ─────────────────────────────────────────────────────── */

function toDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

function pad(n: number) {
  return n < 10 ? `0${n}` : `${n}`
}

function isoOf(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function addDays(iso: string, days: number) {
  const d = toDate(iso)
  d.setDate(d.getDate() + days)
  return isoOf(d)
}

function md(iso: string) {
  const d = toDate(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function fmtHour(v: number) {
  const h = Math.floor(v)
  const m = Math.round((v - h) * 60)
  return `${pad(h)}:${pad(m)}`
}

/* ── 曲线的平滑走线 ─────────────────────────────────────────────────── */

type Pt = { x: number; y: number }

function smoothLine(pts: Pt[]) {
  if (pts.length === 0) return ''
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`
  let d = `M ${pts[0].x} ${pts[0].y}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c1y = p1.y + (p2.y - p0.y) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6
    const c2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`
  }
  return d
}

/* ══════════════════════════════════════════════════════════════════════ */

type DragState = {
  id: string
  title: string
  time: string
  platform?: string
  status?: ScheduleSlot['status']
  /** 从哪来：0~6 是某一天，-1 是待排区 */
  from: number
  x: number
  y: number
  dx: number
  dy: number
  w: number
  /** 正悬在哪一列 */
  over: number
}

export default function Schedule({ state = {}, actions = {}, compact = false }: ScheduleProps) {
  const { weekStart = '2026-11-16', today = '2026-11-20', weekOffset = 0 } = state

  // A completed drop can be displayed until the authoritative overview is refreshed.
  const [applied, setApplied] = useState<{source:ScheduleState, slots:ScheduleSlot[], backlog:ScheduleSlot[]} | null>(null)
  const current = applied?.source.slots === state.slots && applied?.source.backlog === state.backlog ? applied : null
  const slots = current?.slots ?? state.slots ?? []
  const backlog = current?.backlog ?? state.backlog ?? []
  const saving = useRef(false)
  // weekStart 已经是画布算好的那一周：这里不再自己平移日期，翻周交给 shiftWeek。
  // 没有热度数据时没有「最热时段」可对齐：默认关着，拖到哪儿就是哪儿。
  const [snapToPeak, setSnapToPeak] = useState(() => (state.peaks?.length ?? 0) > 0)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [focusDay, setFocusDay] = useState<number | null>(null)

  const traffic = state.traffic ?? []
  const peaks = state.peaks ?? []

  const colRefs = useRef(new Map<number, HTMLElement>())
  const gradId = useId().replace(/:/g, '')

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 2600)
    return () => window.clearTimeout(t)
  }, [toast])

  const monday = weekStart
  const dates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(monday, i)), [monday])
  const todayIdx = useMemo(() => dates.findIndex((d) => d === today), [dates, today])
  const isCurrentWeek = weekOffset === 0

  const byDay = useMemo(() => {
    const map: ScheduleSlot[][] = [[], [], [], [], [], [], []]
    for (const s of slots) {
      if (s.day !== undefined && s.day >= 0 && s.day < 7) map[s.day].push(s)
    }
    for (const list of map) list.sort((a, b) => a.time.localeCompare(b.time))
    return map
  }, [slots])

  const doneCount = slots.filter((s) => s.status === 'ready').length

  /** 落在这天的哪个时刻：开着对齐、且这天真有热度数据时才挪；拖放预览和真正写入都走这里。 */
  const landingTime = useCallback(
    (day: number, time: string) => {
      if (!snapToPeak || day < 0) return time
      const peak = peaks[day]
      return peak == null ? time : fmtHour(peak)
    },
    [peaks, snapToPeak],
  )

  /* ── 落下去：改期、换时间 ─────────────────────────────────────────── */

  const applyMove = useCallback(
    async (id: string, from: number, to: number) => {
      if (from === to || saving.current) return
      const found = (from === -1 ? backlog : slots).find(slot => slot.id === id)
      if (!found) return
      saving.current = true
      try {
        const time = landingTime(to, found.time)
        const move = from === -1 ? actions.place : actions.reschedule
        const operation = to < 0 ? actions.unschedule : move
        if (!operation) return
        const saved = to < 0 ? await actions.unschedule!(id) : await move!(id, to, time)
        if (saved === false) return
        const next = { ...found, time, day: to < 0 ? undefined : to }
        setApplied({ source:state,
          slots: [...slots.filter(s => s.id !== id), ...(to < 0 ? [] : [next])],
          backlog: [...backlog.filter(s => s.id !== id), ...(to < 0 ? [next] : [])],
        })
      } catch (error) { setToast(error instanceof Error ? error.message : '排期调整失败。') }
      finally { saving.current = false }
    },
    [actions, backlog, landingTime, slots, state],
  )

  /* ── 拖 ───────────────────────────────────────────────────────────── */

  const hitTest = useCallback((x: number, y: number) => {
    for (const [day, el] of colRefs.current) {
      const r = el.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return day
    }
    return null
  }, [])

  const beginDrag = (e: React.PointerEvent<HTMLElement>, slot: ScheduleSlot, from: number) => {
    if (e.button !== 0 || slot.status === 'published') return
    const r = e.currentTarget.getBoundingClientRect()
    setDrag({
      id: slot.id,
      title: slot.title,
      time: slot.time,
      platform: slot.formLabel,
      status: slot.status,
      from,
      x: e.clientX,
      y: e.clientY,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      w: Math.min(r.width, 240),
      over: from,
    })
  }

  const commitRef = useRef(() => {})
  commitRef.current = () => {
    const d = drag
    if (!d) return
    if (d.over !== d.from) applyMove(d.id, d.from, d.over)
    setDrag(null)
  }

  const dragging = drag !== null
  useEffect(() => {
    if (!dragging) return
    const move = (ev: PointerEvent) => {
      const over = hitTest(ev.clientX, ev.clientY)
      setDrag((d) => (d ? { ...d, x: ev.clientX, y: ev.clientY, over: over ?? d.over } : d))
    }
    const up = () => commitRef.current()
    const cancel = () => setDrag(null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [dragging, hitTest])

  /** 键盘也能挪：卡片上按左右方向键换一天 */
  const nudge = (slot: ScheduleSlot, delta: number) => {
    const from = slot.day ?? -1
    if (from < 0 || slot.status === 'published') return
    const to = Math.max(0, Math.min(6, from + delta))
    if (to === from) return
    applyMove(slot.id, from, to)
  }

  const pagesLabel = `${md(dates[0])} — ${md(dates[6])}`

  const pinToCalendar = () => {
    if (!actions.addToCalendar) return
    actions.addToCalendar()
    // 只把一句话写进输入框；发没发出去、排没排进日历，都不是这一下能保证的。
    setToast('已经写进输入框了，按回车发送。')
  }

  /* ── 曲线 ─────────────────────────────────────────────────────────── */

  const W = 700
  const H = 104
  const TOP = 12
  const BOT = H - 6
  const pts = useMemo(
    () =>
      traffic.map((v, i) => ({
        x: (W * (i + 0.5)) / 7,
        y: TOP + (1 - Math.max(0, Math.min(1, v))) * (BOT - TOP),
      })),
    [traffic],
  )
  const linePath = smoothLine(pts)
  const areaPath = pts.length ? `${linePath} L ${W} ${BOT} L 0 ${BOT} Z` : ''

  return (
    <div className="flex h-full min-h-0 flex-col bg-paper text-ink" data-folio-calendar={compact ? "week" : "schedule"} data-testid="magazine-schedule">
      {/* ── 抬头 ─────────────────────────────────────────────────── */}
      {!compact && <header className="folio-page-head">
        <div><h1>排期</h1><p>{pagesLabel} · {slots.length} 条要发，其中 {doneCount} 条已经定稿</p></div>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-[9px] border border-line bg-surface p-0.5">
            <button
              type="button"
              disabled={!actions.shiftWeek}
              onClick={() => actions.shiftWeek?.(-1)}
              className="rounded-[7px] px-2.5 py-1.5 text-[12px] text-ink-2 transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              aria-label="上一周"
            >
              ←
            </button>
            <button
              type="button"
              disabled={!actions.thisWeek}
              onClick={() => actions.thisWeek?.()}
              className={`num rounded-[7px] px-2.5 py-1.5 text-[12px] tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isCurrentWeek ? 'bg-soft text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink'
              }`}
            >
              本周
            </button>
            <button
              type="button"
              disabled={!actions.shiftWeek}
              onClick={() => actions.shiftWeek?.(1)}
              className="rounded-[7px] px-2.5 py-1.5 text-[12px] text-ink-2 transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              aria-label="下一周"
            >
              →
            </button>
          </div>

          <button
            type="button"
            onClick={pinToCalendar}
            disabled={!actions.addToCalendar}
            data-testid="schedule-pin"
            className="flex items-center gap-1.5 rounded-[9px] bg-accent px-3.5 py-2 text-[12.5px] font-medium text-[var(--stage-c-canvas)] transition-all hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span aria-hidden className="text-[13px] leading-none">＋</span>
            让助手把这周写进日历
          </button>
        </div>
      </header>}

      {!compact && <p className="folio-calendar-hint">
        拖动纸片，或选中后按左右方向键改期。到时只提醒你，不会替你发出去。
      </p>}

      {/* ── 一周七列 ─────────────────────────────────────────────── */}
      <div className="schedule-week flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-2 pt-4">
        <div className="schedule-week-grid min-h-0 flex-1">
          {DAY_NAMES.map((name, i) => {
            const isToday = i === todayIdx
            const isOver = drag?.over === i && drag.from !== i
            const list = byDay[i]
            return (
              <div
                key={name}
                ref={(el) => {
                  if (el) colRefs.current.set(i, el)
                  else colRefs.current.delete(i)
                }}
                onPointerEnter={() => setFocusDay(i)}
                onPointerLeave={() => setFocusDay((d) => (d === i ? null : d))}
                data-folio-day={isOver ? "over" : isToday ? "today" : ""}
                className={`flex min-h-[180px] flex-col rounded-[11px] border transition-colors duration-150 ${
                  isOver
                    ? 'border-accent bg-accent-soft'
                    : isToday
                      ? 'border-[var(--stage-c-line-2)] bg-soft'
                      : 'border-line bg-surface'
                }`}
                style={isOver ? { borderStyle: 'dashed' } : undefined}
                data-testid={`schedule-day-${i}`}
              >
                <div className="flex items-baseline justify-between gap-1 px-2.5 pb-1.5 pt-2.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className={`text-[12px] font-medium ${isToday ? 'text-ink' : 'text-ink-2'}`}>
                      {name}
                    </span>
                    <span className="num text-[10.5px] tabular-nums text-ink-3">{md(dates[i])}</span>
                  </div>
                  {isToday && (
                    <span className="rounded-full bg-ink px-1.5 py-px text-[9.5px] text-paper">今天</span>
                  )}
                </div>

                {peaks[i] != null && (
                  <div className="px-2.5 pb-1 text-[10px] tabular-nums text-ink-3">
                    最热 <span className="num">{fmtHour(peaks[i])}</span>
                  </div>
                )}

                <div className="flex flex-1 flex-col gap-1.5 px-1.5 pb-2">
                  {list.map((slot) => {
                    const lifted = drag?.id === slot.id
                    return (
                      <div key={slot.id} className="touch-none select-none" style={{ opacity: lifted ? 0.25 : undefined }}>
                        <ScheduleCard
                          slot={slot}
                          onPointerDown={(e) => beginDrag(e, slot, i)}
                          onNudge={(d) => nudge(slot, d)}
                          onPublished={() => actions.markPublished?.(slot.id)}
                          highlight={drag !== null && !lifted}
                        />
                      </div>
                    )
                  })}

                  {list.length === 0 && isOver && (
                    <div className="flex flex-1 items-center justify-center rounded-[8px] border border-dashed border-accent px-1 text-center text-[11px] text-accent">
                      放这里
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* ── 待排 ─────────────────────────────────────────────── */}
        {!compact && <div
          ref={(el) => {
            if (el) colRefs.current.set(-1, el)
            else colRefs.current.delete(-1)
          }}
          className={`mt-2 rounded-[11px] border px-3 py-2.5 transition-colors ${
            drag?.over === -1 && drag.from !== -1
              ? 'border-accent bg-accent-soft'
              : 'border-line bg-soft'
          }`}
          style={drag?.over === -1 ? { borderStyle: 'dashed' } : undefined}
          data-testid="schedule-backlog"
        >
          <div className="mb-2 flex items-baseline gap-2">
            <span className="text-[12px] font-medium text-ink-2">待排</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {backlog.map((slot) => (
              <div key={slot.id} className="touch-none select-none" style={{ opacity: drag?.id === slot.id ? 0.25 : undefined }}>
                <button
                  type="button"
                  onPointerDown={(e) => beginDrag(e, slot, -1)}
                  className="flex max-w-[230px] cursor-grab items-center gap-2 rounded-[8px] border border-line bg-surface px-2.5 py-1.5 text-left transition-colors hover:border-[var(--stage-c-line-2)] active:cursor-grabbing"
                  data-testid={`schedule-backlog-${slot.id}`}
                >
                  <span className="truncate text-[12px] text-ink-2">{slot.title}</span>
                  <span className="num shrink-0 text-[10.5px] tabular-nums text-ink-3">{slot.time}</span>
                </button>
                {actions.arrange ? <div className="mt-1 select-auto">{actions.arrange(slot)}</div> : null}
              </div>
            ))}
            {backlog.length === 0 && (
              <span className="text-[11.5px] text-ink-3">
                {slots.length === 0 ? '还没有排期，先在对话里说一句把稿子排进来。' : '没有攒着的了，这一周都排满了。'}
              </span>
            )}
          </div>
        </div>}
      </div>

      {/* ── 人多不多：没有真实数据时整段不出现，不拿演示曲线充数 ──── */}
      {(state.traffic?.length ?? 0) > 0 && <section className="flex min-h-[150px] flex-col border-t border-line px-7 py-4" data-testid="schedule-traffic">
        <div className="mb-1 flex items-baseline justify-between">
          <p className="text-[12px] text-ink-2">
            这一周大家什么时候在
            {focusDay !== null && (
              <span className="ml-1.5 text-ink-3">
                · {DAY_NAMES[focusDay]} 最热 <span className="num tabular-nums">{fmtHour(peaks[focusDay] ?? 20)}</span>
              </span>
            )}
          </p>
          <p className="text-[11px] text-ink-3">相对热度，不是播放量</p>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block min-h-[92px] w-full flex-1 overflow-visible"
          aria-hidden
        >
          <defs>
            <linearGradient id={`wave-${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--stage-c-accent)" stopOpacity="0.18" />
              <stop offset="100%" stopColor="var(--stage-c-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {[0.25, 0.5, 0.75].map((g) => (
            <line
              key={g}
              x1="0"
              x2={W}
              y1={TOP + g * (BOT - TOP)}
              y2={TOP + g * (BOT - TOP)}
              stroke="var(--stage-c-line)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {areasafe(areaPath, gradId)}
          <path
            d={linePath}
            fill="none"
            stroke="var(--stage-c-accent)"
            strokeOpacity="0.62"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />

          {pts.map((p, i) => {
            const on = focusDay === i
            return (
              <g key={i}>
                {on && (
                  <line
                    x1={p.x}
                    x2={p.x}
                    y1={TOP - 6}
                    y2={BOT}
                    stroke="var(--stage-c-accent)"
                    strokeOpacity="0.28"
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={on ? 4 : 2.6}
                  fill={on ? 'var(--stage-c-accent)' : 'var(--stage-c-surface)'}
                  stroke="var(--stage-c-accent)"
                  strokeOpacity={on ? 1 : 0.6}
                  strokeWidth="1.2"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            )
          })}
        </svg>

        {/* 七列标签，跟上面的列对齐 */}
        <div className="mt-1.5 grid grid-cols-7 gap-2">
          {DAY_NAMES.map((name, i) => {
            const count = byDay[i].length
            return (
              <button
                key={name}
                type="button"
                onPointerEnter={() => setFocusDay(i)}
                onPointerLeave={() => setFocusDay((d) => (d === i ? null : d))}
                onClick={() => setFocusDay(i)}
                className={`rounded-[6px] px-1 py-0.5 text-center transition-colors ${
                  focusDay === i ? 'text-ink' : 'text-ink-3 hover:text-ink-2'
                }`}
              >
                <span className="num block text-[10.5px] tabular-nums">
                  {DAY_SHORT[i]}
                  {count > 0 ? ` · ${count}` : ''}
                </span>
              </button>
            )
          })}
        </div>
      </section>}

      {/* ── 底下的小开关 ─────────────────────────────────────────── */}
      {!compact && <footer className="flex items-center justify-between border-t border-line px-7 py-2.5">
        <button
          type="button"
          disabled={!peaks.length}
          aria-pressed={snapToPeak}
          title={!peaks.length ? "有分时热度数据后可启用" : undefined}
          onClick={() => setSnapToPeak((v) => !v)}
          className="flex items-center gap-2 text-[11.5px] text-ink-2 transition-colors hover:text-ink"
        >
          <span
            className={`relative h-[16px] w-[28px] rounded-full transition-colors ${
              snapToPeak ? 'bg-accent' : 'bg-[var(--stage-c-line-2)]'
            }`}
          >
            <span
              className="absolute top-[2px] h-[12px] w-[12px] rounded-full bg-white shadow-sm"
              style={{ left: snapToPeak ? 14 : 2 }}
            />
          </span>
          拖过去时顺手挪到那天最热的时段
        </button>
      </footer>}

      {/* ── 拖着的那张 ───────────────────────────────────────────── */}
      {drag && (
        <div
          className="pointer-events-none fixed z-50"
          style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w }}
        >
          <div className="rotate-[1.5deg] rounded-[9px] border border-accent bg-surface px-2.5 py-2 shadow-[var(--stage-sh-pop)]">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[12px] font-medium text-ink">{drag.title}</span>
              <span className="num shrink-0 text-[10.5px] tabular-nums text-accent">
                {landingTime(drag.over, drag.time)}
              </span>
            </div>
            <div className="mt-0.5 text-[10px] text-ink-3">
              {drag.over === -1 ? '放回待排' : `${DAY_NAMES[drag.over]} · 落在这里就是发布时间`}
            </div>
          </div>
        </div>
      )}

      {/* ── 一句话回执 ───────────────────────────────────────────── */}
      {toast && (
        <div
          className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-line bg-surface px-4 py-2 text-[12px] text-ink shadow-[var(--stage-sh-lift)]"
          data-testid="schedule-toast"
        >
          {toast}
        </div>
      )}
    </div>
  )
}

function areasafe(d: string, id: string) {
  if (!d) return null
  return <path d={d} fill={`url(#wave-${id})`} />
}

/* ── 一张卡片 ───────────────────────────────────────────────────────── */

function ScheduleCard({
  slot,
  onPointerDown,
  onNudge,
  onPublished,
  highlight,
}: {
  slot: ScheduleSlot
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void
  onNudge: (delta: number) => void
  onPublished?: () => void
  highlight: boolean
}) {
  const status = slot.status ?? 'draft'
  const tone =
    status === 'ready' || status === 'published'
      ? { color: 'var(--stage-ok)', bg: 'var(--stage-ok-soft)' }
      : status === 'check'
        ? { color: 'var(--stage-warn)', bg: 'var(--stage-warn-soft)' }
        : { color: 'var(--stage-c-ink-3)', bg: 'var(--stage-c-soft)' }
  const due = Boolean(slot.due) && status !== 'published' && Boolean(onPublished)

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${slot.title}，${DAY_NAMES[slot.day ?? 0]} ${slot.time}`}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          onNudge(-1)
        } else if (e.key === 'ArrowRight') {
          e.preventDefault()
          onNudge(1)
        }
      }}
      className={`group cursor-grab rounded-[9px] border bg-surface px-2.5 py-2 text-left transition-all active:cursor-grabbing ${
        highlight ? 'border-line hover:border-[var(--stage-c-line-2)]' : 'border-line'
      } hover:shadow-[var(--stage-sh-flat)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent`}
      data-folio-slip="" data-testid={`schedule-card-${slot.id}`}
    >
      <div className="flex items-start justify-between gap-1.5">
        <span className="line-clamp-2 text-[12px] font-medium leading-[1.35] text-ink">{slot.title}</span>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-1">
        <span className="num text-[10.5px] tabular-nums text-ink-2">{slot.time}</span>
        {slot.formLabel && (
          <span className="truncate rounded-[4px] px-1 py-px text-[9.5px] text-ink-3" style={{ background: 'var(--stage-c-soft)' }}>
            {slot.formLabel}
          </span>
        )}
      </div>
      <div className="mt-1 flex items-center gap-1">
        <span className="h-[5px] w-[5px] shrink-0 rounded-full" style={{ background: tone.color }} />
        <span className="truncate text-[9.5px]" style={{ color: tone.color }}>
          {STATUS_TEXT[status]}
        </span>
      </div>
      {due && (
        <button
          type="button"
          data-testid={`schedule-published-${slot.id}`}
          className="mt-1.5 w-full rounded-[6px] border border-[var(--stage-c-line-2)] px-2 py-1 text-[10.5px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            onPublished?.()
          }}
        >
          已发了
        </button>
      )}
    </div>
  )
}
