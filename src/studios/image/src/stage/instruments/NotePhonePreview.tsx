import { useCallback, useState } from 'react'
import {
  LayoutGroup,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'framer-motion'
import { ChevronLeft, ChevronRight, Eye, EyeOff, Heart, ScanLine } from 'lucide-react'

/* ══════════════════════════════════════════════════════════════════════
   手机预览 · 一页图文长什么样
   ──────────────────────────────────────────────────────────────────────
   指针在上头走动，机身最多歪四度，一道高光扫过去。
   详情和列表两个看法之间切换，同一张图会从大图缩回格子里——
   是同一张图在移动，不是两套画面在不同地方各演一遍。
   打开遮挡区，能看见顶部和底部会被手机自己的界面盖住多少。
   ══════════════════════════════════════════════════════════════════════ */

export type NotePage = {
  id: string
  /** 小标，例如「下班之后」 */
  kicker?: string
  title: string
  /** 正文，一两段 */
  body?: string
  /** 配图色块，直接给一段 CSS 渐变 */
  tone?: string
  /** 点赞数 */
  likes?: number
  tags?: string[]
}

export type NotePhonePreviewProps = {
  pages: NotePage[]
  /** 当前页；不给就自己管 */
  index?: number
  onIndexChange?: (index: number) => void
  /** 详情 / 列表；不给就自己管 */
  view?: 'detail' | 'feed'
  onViewChange?: (view: 'detail' | 'feed') => void
  /** 作者名，列表和详情右上角都用它 */
  author?: string
  className?: string
}

const fmt = (n: number) => String(n).padStart(2, '0')

/** 一万以上收成「1.2 万」，读起来轻一点 */
const fmtLikes = (n: number) =>
  n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')} 万` : String(n)

/** 列表里其余几条的缩略图，压得很轻，不抢当前这一条 */
const PLACEHOLDER_TONES = [
  'linear-gradient(152deg, #e9d9c6, #cbb397)',
  'linear-gradient(152deg, #d9e3e1, #a7bfb9)',
  'linear-gradient(152deg, #e6ded0, #c1b191)',
  'linear-gradient(152deg, #e0e2e7, #b4bbc5)',
  'linear-gradient(152deg, #e7dcd8, #bfa69d)',
]

const DEFAULT_TONE =
  'linear-gradient(152deg, var(--stage-c-accent-soft) 0%, var(--stage-c-canvas-deep) 62%, var(--stage-c-soft) 100%)'

function Pill({
  active,
  children,
  onClick,
}: {
  active: boolean
  children: React.ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex h-[30px] flex-1 items-center justify-center rounded-full text-[11.5px] transition-colors duration-150 ${
        active
          ? 'bg-ink text-[var(--stage-c-surface)]'
          : 'text-ink-2 hover:bg-hover hover:text-ink'
      }`}
    >
      {children}
    </button>
  )
}

export default function NotePhonePreview({
  pages,
  index,
  onIndexChange,
  view,
  onViewChange,
  author = '下班以后',
  className = '',
}: NotePhonePreviewProps) {
  const reduce = useReducedMotion()
  const [innerIndex, setInnerIndex] = useState(0)
  const [innerView, setInnerView] = useState<'detail' | 'feed'>('detail')
  const [blur, setBlur] = useState(false)
  const [safe, setSafe] = useState(false)
  const [hover, setHover] = useState(false)

  const last = Math.max(0, pages.length - 1)
  const cur = Math.min(last, Math.max(0, index ?? innerIndex))
  const mode = view ?? innerView
  const page = pages[cur]

  // 指针位置 → 最多四度的倾斜
  const mx = useMotionValue(0)
  const my = useMotionValue(0)
  const spring = { stiffness: 170, damping: 18, mass: 0.6 }
  const rotateX = useSpring(useTransform(my, [-1, 1], [4, -4]), spring)
  const rotateY = useSpring(useTransform(mx, [-1, 1], [-4, 4]), spring)
  const sheenX = useSpring(useTransform(mx, [-1, 1], [-70, 70]), spring)
  const sheenY = useSpring(useTransform(my, [-1, 1], [-50, 50]), spring)

  const go = useCallback(
    (next: number) => {
      const t = Math.min(last, Math.max(0, next))
      if (t === cur) return
      if (index === undefined) setInnerIndex(t)
      onIndexChange?.(t)
    },
    [cur, index, last, onIndexChange],
  )

  const setMode = (next: 'detail' | 'feed') => {
    if (next === mode) return
    if (view === undefined) setInnerView(next)
    onViewChange?.(next)
  }

  if (!page) {
    return (
      <div
        className={`flex h-[420px] flex-col items-center justify-center gap-2 rounded-instrument border border-dashed border-line-2 bg-surface/40 ${className}`}
      >
        <p className="text-sm text-ink-2">还没有可以预览的页面。</p>
        <p className="text-xs text-ink-3">选一页，手机上长什么样，这里会先演一遍。</p>
      </div>
    )
  }

  const tone = page.tone ?? DEFAULT_TONE

  return (
    <LayoutGroup id="note-phone">
      <div className={`flex flex-wrap items-center justify-center gap-7 ${className}`}>
        {/* ── 机身 ─────────────────────────────────────── */}
        <div
          className="relative shrink-0"
          style={{ perspective: 1400 }}
          onPointerMove={(e) => {
            if (reduce) return
            const r = e.currentTarget.getBoundingClientRect()
            mx.set(((e.clientX - r.left) / r.width - 0.5) * 2)
            my.set(((e.clientY - r.top) / r.height - 0.5) * 2)
          }}
          onPointerEnter={() => setHover(true)}
          onPointerLeave={() => {
            setHover(false)
            mx.set(0)
            my.set(0)
          }}
        >
          <motion.div
            style={{ rotateX, rotateY, transformStyle: 'preserve-3d' }}
            className="relative rounded-[40px] p-[9px]"
          >
            {/* 外壳 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[40px]"
              style={{
                background: 'linear-gradient(158deg, #33353a 0%, #17181b 46%, #0b0c0e 100%)',
                boxShadow:
                  '0 34px 64px -34px rgb(0 0 0 / 0.6), 0 2px 0 0 rgb(255 255 255 / 0.1) inset, 0 0 0 0.5px rgb(0 0 0 / 0.5)',
              }}
            />

            <div
              className="relative h-[540px] w-[252px] overflow-hidden rounded-[32px]"
              style={{ background: 'var(--stage-c-surface)' }}
            >
              {/* 状态栏与刘海 */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex h-8 items-center justify-between px-4">
                <span className="num text-[10px] font-semibold text-ink">{'9:41'}</span>
                <span className="flex items-center gap-[3px]" aria-hidden="true">
                  <span className="h-[5px] w-[5px] rounded-full bg-ink/70" />
                  <span className="h-[5px] w-[5px] rounded-full bg-ink/40" />
                  <span className="h-[5px] w-[5px] rounded-full bg-ink/20" />
                </span>
              </div>
              <div
                aria-hidden="true"
                className="absolute left-1/2 top-[9px] z-30 h-[17px] w-[66px] -translate-x-1/2 rounded-full bg-[#0b0c0e]"
              />

              {/* 屏幕内容 */}
              <div
                className="absolute inset-x-0 bottom-0 top-8 flex flex-col"
                style={{
                  filter: blur ? 'blur(1.7px) contrast(1.35) saturate(0.92)' : 'none',
                  transition: 'filter 240ms var(--stage-ease-out-expo)',
                }}
              >
                {mode === 'detail' ? (
                  <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex min-h-0 flex-1 flex-col px-3.5">
                      <motion.div
                        layoutId="note-hero"
                        transition={{ type: 'spring', stiffness: 280, damping: 30 }}
                        className="relative min-h-[168px] w-full flex-1 overflow-hidden rounded-[14px]"
                        style={{ background: tone }}
                      >
                        <div
                          aria-hidden="true"
                          className="absolute inset-0"
                          style={{
                            backgroundImage:
                              'radial-gradient(rgb(255 255 255 / 0.16) 0.6px, transparent 0.6px)',
                            backgroundSize: '9px 9px',
                            opacity: 0.7,
                          }}
                        />
                        <span className="num absolute left-2.5 top-2 rounded-full bg-black/30 px-1.5 text-[9.5px] leading-[16px] text-white/90 backdrop-blur-sm">
                          {fmt(cur + 1)} / {fmt(pages.length)}
                        </span>
                      </motion.div>

                      <div className="mt-3 shrink-0">
                        {page.kicker && (
                          <p className="text-[10px] tracking-[0.14em] text-accent">
                            {page.kicker}
                          </p>
                        )}
                        <h4 className="mt-1 font-serif text-[15.5px] leading-[1.42] text-ink">
                          {page.title}
                        </h4>
                        {page.body && (
                          <p
                            className="mt-2 text-[11px] leading-[1.75] text-ink-2"
                            style={{
                              display: '-webkit-box',
                              WebkitLineClamp: 5,
                              WebkitBoxOrient: 'vertical',
                              overflow: 'hidden',
                            }}
                          >
                            {page.body}
                          </p>
                        )}
                        {!!page.tags?.length && (
                          <p className="mt-2 flex flex-wrap gap-1">
                            {page.tags.map((t) => (
                              <span
                                key={t}
                                className="rounded-full bg-soft px-1.5 py-[1px] text-[9.5px] leading-4 text-ink-2"
                              >
                                {t}
                              </span>
                            ))}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* 底栏 */}
                    <div className="mt-2 flex h-11 shrink-0 items-center gap-2 border-t border-line px-3.5">
                      <span
                        className="h-[19px] w-[19px] rounded-full"
                        style={{ background: tone }}
                        aria-hidden="true"
                      />
                      <span className="text-[10.5px] text-ink-2">{author}</span>
                      <span className="ml-auto flex items-center gap-1 text-[10.5px] text-ink-3">
                        <Heart size={11} strokeWidth={2} />
                        <span className="num">{fmtLikes(page.likes ?? 0)}</span>
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-baseline justify-between px-3.5 pb-2 pt-1">
                      <span className="font-serif text-[13px] text-ink">发现</span>
                      <span className="text-[9.5px] text-ink-3">关注 · 推荐</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-2 gap-y-2.5 overflow-hidden px-2.5">
                      <div>
                        <motion.div
                          layoutId="note-hero"
                          transition={{ type: 'spring', stiffness: 280, damping: 30 }}
                          className="h-[132px] w-full overflow-hidden rounded-[11px]"
                          style={{ background: tone }}
                        />
                        <p
                          className="mt-1.5 text-[10px] leading-[1.5] text-ink"
                          style={{
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden',
                          }}
                        >
                          {page.title}
                        </p>
                        <p className="num mt-0.5 text-[9px] text-ink-3">{fmtLikes(page.likes ?? 0)} 赞</p>
                      </div>
                      {[0, 1, 2, 3, 4].map((k) => (
                        <div key={k} aria-hidden="true">
                          <div
                            className="h-[132px] w-full rounded-[11px]"
                            style={{
                              background: PLACEHOLDER_TONES[k % PLACEHOLDER_TONES.length],
                              opacity: 0.5,
                            }}
                          />
                          <div className="mt-1.5 space-y-1">
                            <span className="block h-[5px] w-[86%] rounded-full bg-line-2" />
                            <span className="block h-[5px] w-[58%] rounded-full bg-line-2" />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 安全区遮挡 */}
              {safe && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="pointer-events-none absolute inset-0 z-20"
                  aria-hidden="true"
                >
                  <div
                    className="absolute inset-x-0 top-0 flex h-9 items-end justify-end border-b border-dashed pb-[1px] pr-2"
                    style={{ background: 'var(--stage-anno-soft)', borderColor: 'var(--stage-anno)' }}
                  >
                    <span className="text-[9px] leading-3" style={{ color: 'var(--stage-anno)' }}>
                      顶部会挡住
                    </span>
                  </div>
                  <div
                    className="absolute inset-x-0 bottom-0 flex h-[46px] items-start justify-center border-t border-dashed pt-[2px]"
                    style={{ background: 'var(--stage-anno-soft)', borderColor: 'var(--stage-anno)' }}
                  >
                    <span className="text-[9px] leading-3" style={{ color: 'var(--stage-anno)' }}>
                      底部会挡住
                    </span>
                  </div>
                </motion.div>
              )}

              {/* 高光扫射 */}
              <motion.div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-40"
                style={{ x: sheenX, y: sheenY, opacity: hover ? 1 : 0.45 }}
                transition={{ opacity: { duration: 0.3 } }}
              >
                <div
                  className="h-full w-full"
                  style={{
                    background:
                      'linear-gradient(108deg, transparent 30%, rgb(255 255 255 / 0.16) 44%, rgb(255 255 255 / 0.34) 50%, rgb(255 255 255 / 0.14) 56%, transparent 70%)',
                    mixBlendMode: 'soft-light',
                  }}
                />
              </motion.div>

              {/* 手势条 */}
              <div
                aria-hidden="true"
                className="absolute bottom-[6px] left-1/2 z-30 h-[3px] w-[86px] -translate-x-1/2 rounded-full bg-ink/25"
              />
            </div>
          </motion.div>
        </div>

        {/* ── 旁边的小控制台 ───────────────────────────── */}
        <div className="w-[190px] space-y-3.5">
          <div>
            <p className="mb-1.5 text-[11px] text-ink-3">看哪一种</p>
            <div className="flex gap-1 rounded-full border border-line p-[2px]">
              <Pill active={mode === 'detail'} onClick={() => setMode('detail')}>
                详情
              </Pill>
              <Pill active={mode === 'feed'} onClick={() => setMode('feed')}>
                列表
              </Pill>
            </div>
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setBlur((v) => !v)}
              aria-pressed={blur}
              className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-hover"
            >
              <span
                className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full ${
                  blur ? 'bg-accent text-white' : 'bg-soft text-ink-2'
                }`}
              >
                {blur ? <EyeOff size={13} /> : <Eye size={13} />}
              </span>
              <span className="min-w-0">
                <span className="block text-[11.5px] text-ink">扫一眼</span>
                <span className="block text-[10px] text-ink-3">模糊一点，只看大形</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSafe((v) => !v)}
              aria-pressed={safe}
              className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-hover"
            >
              <span
                className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full ${
                  safe ? 'bg-accent text-white' : 'bg-soft text-ink-2'
                }`}
              >
                <ScanLine size={13} />
              </span>
              <span className="min-w-0">
                <span className="block text-[11.5px] text-ink">显示遮挡区</span>
                <span className="block text-[10px] text-ink-3">看看哪里会被挡住</span>
              </span>
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-line pt-2.5">
            <button
              type="button"
              onClick={() => go(cur - 1)}
              disabled={cur === 0}
              aria-label="上一页"
              className="flex h-7 items-center gap-0.5 rounded-full border border-line px-2 text-[11px] text-ink-2 transition-colors hover:bg-hover hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <ChevronLeft size={13} />
              上一页
            </button>
            <span className="num text-[11px] text-ink-3">
              {fmt(cur + 1)} / {fmt(pages.length)}
            </span>
            <button
              type="button"
              onClick={() => go(cur + 1)}
              disabled={cur === last}
              aria-label="下一页"
              className="flex h-7 items-center gap-0.5 rounded-full border border-line px-2 text-[11px] text-ink-2 transition-colors hover:bg-hover hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
            >
              下一页
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </LayoutGroup>
  )
}
