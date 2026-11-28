import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'

/* ══════════════════════════════════════════════════════════════════════
   版本 · 一条横轨
   ──────────────────────────────────────────────────────────────────────
   存过的每一版在轨上留一道竖线。点某一道，或者按住沿着轨来回拖，
   指针会跟着走；右边说出这一版改了什么。
   ══════════════════════════════════════════════════════════════════════ */

export type VersionNote = {
  /** 版本号：1、2、3…… */
  v: number
  /** 这一版改了什么，一句话 */
  note: string
  /** 什么时候存的，例如 11-18 14:20 */
  at?: string
  /** 谁动的 */
  by?: string
  /** 这一版是不是发布出去的版本 */
  shipped?: boolean
}

export type VersionDialProps = {
  versions: VersionNote[]
  /** 当前停在哪一版 */
  current: number
  onSelect: (v: number) => void
  /** 轨上方的小标题，默认「版本」 */
  label?: string
  className?: string
}

export default function VersionDial({
  versions,
  current,
  onSelect,
  label = '版本',
  className = '',
}: VersionDialProps) {
  const railRef = useRef<HTMLDivElement | null>(null)
  const [scrubbing, setScrubbing] = useState(false)
  const listId = useId()

  const sorted = useMemo(() => [...versions].sort((a, b) => a.v - b.v), [versions])
  const idx = Math.max(0, sorted.findIndex((x) => x.v === current))
  const here = sorted[idx]

  const pick = useCallback(
    (v: number | undefined) => {
      if (v === undefined || v === current) return
      onSelect(v)
    },
    [current, onSelect],
  )

  const nearestFromPointer = useCallback(
    (clientX: number) => {
      const el = railRef.current
      if (!el || sorted.length === 0) return undefined
      const box = el.getBoundingClientRect()
      if (box.width <= 0) return sorted[0].v
      const t = Math.min(1, Math.max(0, (clientX - box.left) / box.width))
      const i = Math.round(t * (sorted.length - 1))
      return sorted[i]?.v
    },
    [sorted],
  )

  if (!sorted.length) {
    return (
      <div
        className={`flex h-[132px] flex-col items-center justify-center gap-1.5 rounded-instrument border border-dashed border-line-2 bg-surface/40 ${className}`}
      >
        <p className="text-sm text-ink-2">还没有存过版本。</p>
        <p className="text-xs text-ink-3">改完一处点「存一版」，这里就会留下一道。</p>
      </div>
    )
  }

  const pct = sorted.length === 1 ? 50 : (idx / (sorted.length - 1)) * 100
  const labelEvery = sorted.length > 9 ? Math.ceil(sorted.length / 6) : 1

  return (
    <section
      className={`rounded-instrument border border-line bg-surface px-4 pb-3 pt-3.5 ${className}`}
      aria-label={`${label}，共 ${sorted.length} 版`}
    >
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h4 className="text-[12px] tracking-[0.08em] text-ink-2">{label}</h4>
          <span className="num text-[11px] text-ink-3">共 {sorted.length} 版</span>
        </div>
        <span className="num text-[11px] text-ink-3">
          v{here.v} / v{sorted[sorted.length - 1].v}
        </span>
      </div>

      <div className="mt-5 flex items-stretch gap-5">
        {/* ── 横轨 ───────────────────────────────────── */}
        <div className="min-w-0 flex-1">
          <div
            ref={railRef}
            role="group"
            aria-label={`${label}，左右方向键切换`}
            data-scrubbing={scrubbing ? '1' : '0'}
            className="relative h-[70px] cursor-pointer touch-none select-none"
            onPointerDown={(e) => {
              if (e.button !== 0) return
              ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
              setScrubbing(true)
              pick(nearestFromPointer(e.clientX))
            }}
            onPointerMove={(e) => {
              if (!scrubbing) return
              pick(nearestFromPointer(e.clientX))
            }}
            onPointerUp={() => setScrubbing(false)}
            onPointerCancel={() => setScrubbing(false)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault()
                pick(sorted[Math.min(sorted.length - 1, idx + 1)].v)
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault()
                pick(sorted[Math.max(0, idx - 1)].v)
              } else if (e.key === 'Home') {
                e.preventDefault()
                pick(sorted[0].v)
              } else if (e.key === 'End') {
                e.preventDefault()
                pick(sorted[sorted.length - 1].v)
              }
            }}
            tabIndex={0}
            aria-describedby={listId}
          >
            {/* 轨本体：一条细线，两端渐隐 */}
            <div
              aria-hidden="true"
              className="absolute left-0 right-0 top-[46px] h-px"
              style={{
                background:
                  'linear-gradient(to right, transparent, var(--stage-c-line-2) 4%, var(--stage-c-line-2) 96%, transparent)',
              }}
            />
            {/* 已走过的部分 */}
            <div
              aria-hidden="true"
              className="absolute top-[46px] h-[1.5px] bg-accent transition-[width] duration-300"
              style={{ left: 0, width: `${pct}%`, transitionTimingFunction: 'var(--stage-ease-out-expo)' }}
            />

            {/* 版与版之间的短划，只为了看得出远近 */}
            {sorted.slice(0, -1).map((item, i) => {
              const a = sorted.length === 1 ? 50 : (i / (sorted.length - 1)) * 100
              const stepPct = sorted.length === 1 ? 0 : 100 / (sorted.length - 1)
              return [0.25, 0.5, 0.75].map((f) => (
                <span
                  key={`m-${item.v}-${f}`}
                  aria-hidden="true"
                  className="absolute top-[46px] h-[4px] w-px -translate-y-full bg-line-2"
                  style={{ left: `${a + stepPct * f}%`, opacity: 0.65 }}
                />
              ))
            })}

            {/* 每一版一道竖线 */}
            {sorted.map((item, i) => {
              const at = sorted.length === 1 ? 50 : (i / (sorted.length - 1)) * 100
              const on = item.v === current
              const major = i === 0 || i === sorted.length - 1 || on
              return (
                <span
                  key={item.v}
                  aria-hidden="true"
                  className="absolute top-[46px] w-px -translate-x-1/2"
                  style={{
                    left: `${at}%`,
                    height: on ? 20 : major ? 13 : 8,
                    transform: `translate(-50%, ${on ? -20 : major ? -13 : -8}px)`,
                    background: on ? 'var(--stage-c-accent)' : major ? 'var(--stage-c-ink-3)' : 'var(--stage-c-line-2)',
                    opacity: on ? 1 : 0.85,
                    transition: 'height 180ms var(--stage-ease-out-expo), background 180ms linear',
                  }}
                />
              )
            })}

            {/* 指针：走到哪一版，就停在哪一道上 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 -translate-x-1/2"
              style={{
                left: `${pct}%`,
                transition: scrubbing ? 'none' : 'left 260ms var(--stage-ease-out-expo)',
              }}
            >
              <div className="flex flex-col items-center">
                <span
                  className="num rounded-full px-1.5 text-[11px] leading-[17px] text-white"
                  style={{ background: 'var(--stage-c-accent)' }}
                >
                  v{here.v}
                </span>
                <span className="mt-[3px] h-[9px] w-px" style={{ background: 'var(--stage-c-accent)' }} />
                <span
                  className="h-[7px] w-[7px] rounded-full"
                  style={{
                    background: 'var(--stage-c-accent)',
                    boxShadow: '0 0 0 3px var(--stage-c-accent-soft)',
                  }}
                />
              </div>
            </div>

            {/* 版本号 */}
            {sorted.map((item, i) => {
              const at = sorted.length === 1 ? 50 : (i / (sorted.length - 1)) * 100
              const on = item.v === current
              const show = on || labelEvery === 1 || i % labelEvery === 0 || i === sorted.length - 1
              if (!show) return null
              return (
                <button
                  key={item.v}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    pick(item.v)
                  }}
                  aria-label={`第 ${item.v} 版：${item.note}`}
                  aria-pressed={on}
                  className={`num absolute top-[54px] -translate-x-1/2 rounded px-1 text-[11px] leading-4 transition-colors ${
                    on ? 'font-semibold text-accent' : 'text-ink-3 hover:text-ink-2'
                  }`}
                  style={{ left: `${at}%` }}
                >
                  v{item.v}
                </button>
              )
            })}
          </div>

          {/* 这一版的一句话 */}
          <p id={listId} className="sr-only">
            {sorted.map((x) => `第 ${x.v} 版，${x.note}`).join('；')}
          </p>
        </div>

        {/* ── 改了什么 ────────────────────────────────── */}
        <div className="w-[212px] shrink-0 border-l border-line pl-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] tracking-[0.08em] text-ink-3">改了什么</span>
            {here.shipped && (
              <span className="rounded-full bg-accent-soft px-1.5 py-[1px] text-[10px] leading-4 text-accent">
                已发布
              </span>
            )}
          </div>
          <motion.p
            key={here.v}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="mt-1.5 font-serif text-[13px] leading-[1.65] text-ink"
          >
            {here.note}
          </motion.p>
          <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-[11px] text-ink-3">
            {here.at && <span className="num">{here.at}</span>}
            {here.at && here.by && <span aria-hidden="true">·</span>}
            {here.by && <span>{here.by}</span>}
            {!here.at && !here.by && <span className="num">v{here.v}</span>}
          </p>
        </div>
      </div>
    </section>
  )
}
