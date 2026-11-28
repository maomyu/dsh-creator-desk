import { useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { AtSign, GripHorizontal } from 'lucide-react'

/* ══════════════════════════════════════════════════════════════════════
   图文页 · 扇形排开
   ──────────────────────────────────────────────────────────────────────
   一排页面像摊在桌上：中间那张立着，越往两边越往外倾、越往下沉。
   指针掠过，卡片弹起来、摆正；横着拖出去松手，就换到新位置。
   右上角一枚「引用」，点了把这页交给左边的对话。
   纯展示：所有状态都从 props 来，动作全走回调。
   ══════════════════════════════════════════════════════════════════════ */

export type DeckCard = {
  /** 稳定标识，用于 key 与引用 */
  id: string
  /** 页标题 */
  title: string
  /** 正文摘要，两三行就够 */
  summary: string
  /** 卡片底色倾向：正文页 / 图片页 / 封面 */
  kind?: 'text' | 'photo' | 'cover'
  /** 这页配的图，用色块代替 */
  tone?: string
}

export type FannedCardDeckProps = {
  cards: DeckCard[]
  /** 当前选中的页，缺省取正中那张 */
  activeIndex?: number
  /** 已被引用进对话的页号 */
  pinned?: number[]
  onSelect?: (index: number) => void
  /** 拖拽洗牌：从 from 挪到 to */
  onReorder?: (from: number, to: number) => void
  /** 右上角「引用」 */
  onPin?: (index: number) => void
  /** 底部小字，默认写页数与拖拽提示 */
  caption?: string
  className?: string
}

const CARD_W = 178
const CARD_H = 252
const STEP_MAX = 96
const KIND_LABEL: Record<NonNullable<DeckCard['kind']>, string> = {
  text: '文字页',
  photo: '图片页',
  cover: '封面',
}

export default function FannedCardDeck({
  cards,
  activeIndex,
  pinned = [],
  onSelect,
  onReorder,
  onPin,
  caption,
  className = '',
}: FannedCardDeckProps) {
  const reduce = useReducedMotion()
  const mid = activeIndex ?? Math.floor((cards.length - 1) / 2)
  // 页数多的时候把间距收窄，整排仍然摆得下
  const step = Math.min(STEP_MAX, 700 / Math.max(1, cards.length - 1))
  const [drag, setDrag] = useState<{ i: number; dx: number } | null>(null)
  const grab = useRef<{ i: number; x0: number; moved: boolean } | null>(null)

  if (!cards.length) {
    return (
      <div
        className={`flex h-[330px] flex-col items-center justify-center gap-2 rounded-instrument border border-dashed border-line-2 bg-surface/40 ${className}`}
      >
        <p className="text-sm text-ink-2">这里还没有页面。</p>
        <p className="text-xs text-ink-3">写出第一页，就会出现在这里。</p>
      </div>
    )
  }

  const endDrag = (i: number) => {
    const g = grab.current
    const dx = drag?.i === i ? drag.dx : 0
    if (g && g.i === i && Math.abs(dx) > 6 && onReorder && cards.length > 1) {
      const steps = Math.round(dx / step)
      if (steps !== 0) {
        const to = Math.min(cards.length - 1, Math.max(0, i + steps))
        if (to !== i) onReorder(i, to)
      }
    }
    grab.current = null
    setDrag(null)
  }

  return (
    <div className={className}>
      <div
        className="relative mx-auto flex h-[334px] w-full max-w-[760px] select-none items-center justify-center"
        style={{ perspective: 1200 }}
        role="list"
        aria-label="图文页，摊开成扇形"
      >
        {cards.map((card, i) => {
          const off = i - mid
          const dist = Math.abs(off)
          const x = off * step
          const rotate = reduce ? 0 : off * 3.5
          const y = reduce ? 0 : Math.pow(dist, 1.7) * 8 - (i === mid ? 6 : 0)
          const dragging = drag?.i === i
          const dx = dragging ? drag.dx : 0
          const isActive = i === activeIndex
          const isPinned = pinned.includes(i)

          return (
            <motion.div
              key={card.id}
              role="listitem"
              className="absolute"
              style={{ width: CARD_W, height: CARD_H, zIndex: 20 + (cards.length - dist) }}
              animate={{ x, y, rotate, scale: isActive ? 1.045 : 1 - dist * 0.012 }}
              whileHover={
                reduce
                  ? undefined
                  : { y: y - 24, rotate: 0, scale: 1.075, transition: { type: 'spring', stiffness: 380, damping: 22 } }
              }
              transition={{ type: 'spring', stiffness: 300, damping: 26 }}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                if ((e.target as HTMLElement).closest('[data-nodrag]')) return
                ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
                grab.current = { i, x0: e.clientX, moved: false }
                setDrag({ i, dx: 0 })
              }}
              onPointerMove={(e) => {
                const g = grab.current
                if (!g || g.i !== i) return
                const delta = e.clientX - g.x0
                if (Math.abs(delta) > 6) g.moved = true
                setDrag({ i, dx: delta })
              }}
              onPointerUp={() => {
                if (grab.current?.i === i) endDrag(i)
              }}
              onPointerCancel={() => {
                if (grab.current?.i === i) {
                  grab.current = null
                  setDrag(null)
                }
              }}
            >
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (grab.current?.moved) return
                  onSelect?.(i)
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelect?.(i)
                  }
                }}
                aria-label={`第 ${i + 1} 页：${card.title}`}
                aria-current={isActive ? 'true' : undefined}
                className={`group relative flex h-full w-full cursor-inherit flex-col overflow-hidden rounded-instrument border text-left outline-none transition-[border-color,box-shadow] duration-200 focus-visible:ring-2 focus-visible:ring-accent/50 ${
                  isActive ? 'border-accent/55' : 'border-line'
                }`}
                style={{
                  background: 'var(--stage-c-surface)',
                  boxShadow: isActive ? 'var(--stage-sh-pop)' : 'var(--stage-sh-glass)',
                  transform: dragging
                    ? `translateX(${dx}px) rotate(${dx * 0.014}deg) scale(1.02)`
                    : undefined,
                  cursor: dragging ? 'grabbing' : 'grab',
                  touchAction: 'none',
                }}
              >
                {/* 头图色块：让每一页远看一眼就能分出来 */}
                <div
                  aria-hidden="true"
                  className="relative h-[82px] w-full shrink-0 overflow-hidden"
                  style={{
                    background:
                      card.kind === 'cover'
                        ? `linear-gradient(150deg, var(--stage-c-accent) 0%, color-mix(in oklab, var(--stage-c-accent) 55%, #12100e) 100%)`
                        : card.tone ?? 'linear-gradient(150deg, var(--stage-c-soft), var(--stage-c-canvas-deep))',
                  }}
                >
                  <span className="absolute left-3 top-2.5 font-mono text-[10px] tracking-[0.16em] text-white/75">
                    {String(i + 1).padStart(2, '0')} / {String(cards.length).padStart(2, '0')}
                  </span>
                  {isPinned && (
                    <span className="absolute bottom-2 left-3 rounded-full bg-black/35 px-2 py-[2px] text-[10px] leading-none text-white/90 backdrop-blur-sm">
                      已引用
                    </span>
                  )}
                </div>

                {/* 右上角引用：整张卡都能拖，只有这里不拖 */}
                <button
                  type="button"
                  data-nodrag
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    onPin?.(i)
                  }}
                  aria-label={`把第 ${i + 1} 页引用进对话`}
                  aria-pressed={isPinned}
                  className={`absolute right-2 top-2 flex h-7 items-center gap-1 rounded-full px-2 text-[11px] leading-none backdrop-blur-md transition-all duration-200 ${
                    isPinned
                      ? 'bg-white/85 text-[#151513]'
                      : 'bg-black/25 text-white/85 opacity-0 hover:bg-black/40 group-hover:opacity-100 group-focus-visible:opacity-100'
                  }`}
                >
                  <AtSign size={12} strokeWidth={2.2} />
                  引用
                </button>

                <div className="flex min-h-0 flex-1 flex-col px-3.5 pb-3 pt-3">
                  <h4
                    className="font-serif text-[15px] leading-[1.35] text-ink"
                    style={{ letterSpacing: '0.01em' }}
                  >
                    {card.title}
                  </h4>
                  <p
                    className="mt-1.5 flex-1 text-[11.5px] leading-[1.7] text-ink-2"
                    style={{
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {card.summary}
                  </p>
                  <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                    <span className="text-[10.5px] text-ink-3">
                      {KIND_LABEL[card.kind ?? 'text']}
                    </span>
                    <span className="num text-[10.5px] text-ink-3">3 : 4</span>
                  </div>
                </div>

                {isActive && (
                  <motion.span
                    layoutId="deck-active-rule"
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] bg-accent"
                  />
                )}
              </div>
            </motion.div>
          )
        })}
      </div>

      {/* 拖拽时给一句明确的落点提示 */}
      <div className="mt-1 flex h-5 items-center justify-center gap-2 text-[11.5px] text-ink-3">
        {drag && Math.abs(drag.dx) > step / 2 && onReorder ? (
          <motion.span
            initial={{ opacity: 0, y: 2 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center gap-1.5 text-accent"
          >
            <GripHorizontal size={13} />
            松手，挪到第{' '}
            <span className="num">
              {Math.min(cards.length, Math.max(1, drag.i + Math.round(drag.dx / step) + 1))}
            </span>{' '}
            页
          </motion.span>
        ) : (
          <span>{caption ?? `共 ${cards.length} 页 · 左右拖动可换顺序`}</span>
        )}
      </div>
    </div>
  )
}
