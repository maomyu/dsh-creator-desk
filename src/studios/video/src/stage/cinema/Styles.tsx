/**
 * 画风库：十九套母画风，看图挑。
 *
 * 一张一张看，认出来直接点，点完就写进对话「画风用 X」。
 * 顶上留一张「全部视频」的入口：口播 / 复刻 / Hypit 三类，各自到哪一步了。
 *
 * 界面上不出现仪器黑话：只说「这套」「这条在用」「拿去用」。
 */
import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowUpRight, Check } from 'lucide-react'

export type StyleCategory = '口播包装' | '知识干货' | '生活种草'

export interface StyleItem {
  id: string
  name: string
  category: StyleCategory
  /** 一句话说清这套长什么样 */
  note: string
  /** 原来的封面图（vendor/wanggan 里的真实图片）；没有就退回色块 */
  cover?: string
  /** 封面的底 */
  tone: string
  /** 封面上字用深色还是浅色 */
  ink: 'light' | 'dark'
  /** 这条视频正在用的那套 */
  inUse?: boolean
}

export type StylesState = {
  styles?: StyleItem[]
}

export interface StylesActions {
  /** 点一套之后，把「画风用 X」放进对话 */
  onPick?: (text: string, style: StyleItem) => void
}

export interface StylesProps {
  state?: StylesState
  actions?: StylesActions
  className?: string
}

const cx = (...xs: Array<string | false | null | undefined>) =>
  xs.filter(Boolean).join(' ')

/** 本地绝对路径 → 宿主读文件的地址（和插件的其它页同一个走法）。 */
const fileUrl = (path?: string) => {
  if (typeof path !== 'string' || !path.startsWith('/')) return ''
  try {
    const base = typeof document !== 'undefined' ? document.baseURI : undefined
    return new URL('api/file?path=' + encodeURIComponent(path), base).href
  } catch {
    return ''
  }
}

const CATS: Array<{ key: StyleCategory | 'all'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: '口播包装', label: '口播包装' },
  { key: '知识干货', label: '知识干货' },
  { key: '生活种草', label: '生活种草' },
]

/** 一张封面。有原来的封面图就照图显示；没有才用色块顶上。 */
function Cover({ item, index }: { item: StyleItem; index: number }) {
  const src = fileUrl(item.cover)
  if (src) {
    return (
      <span className="absolute inset-0 overflow-hidden">
        <img
          src={src}
          alt={`${item.name} 封面`}
          loading="lazy"
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
        />
        <span
          aria-hidden
          className="absolute inset-x-0 top-0 h-16"
          style={{ background: 'linear-gradient(to bottom, rgb(0 0 0 / 0.42), transparent)' }}
        />
        <span className="absolute left-2 top-2 inline-flex max-w-[85%] items-center rounded-[4px] bg-black/45 px-1.5 py-[3px] text-[10.5px] leading-none text-white backdrop-blur-sm">
          {item.name}
        </span>
      </span>
    )
  }
  const dark = item.ink === 'dark'
  const fg = dark ? 'rgba(28,26,22,0.86)' : 'rgba(252,250,245,0.92)'
  const dim = dark ? 'rgba(28,26,22,0.44)' : 'rgba(252,250,245,0.54)'
  const v = index % 4
  return (
    <span className="absolute inset-0 overflow-hidden">
      <i
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(88% 76% at 72% 14%, rgb(255 255 255 / 0.13), transparent 60%)',
        }}
      />
      {v === 0 && (
        <span className="absolute inset-0 flex flex-col justify-end p-2.5">
          <span className="mb-1 block h-px w-5" style={{ background: fg, opacity: 0.55 }} />
          <span
            className="block font-serif text-[15px] leading-[1.15] tracking-[-0.01em]"
            style={{ color: fg }}
          >
            {item.name}
          </span>
          <span className="mt-1 block truncate text-[8.5px] leading-none" style={{ color: dim }}>
            {item.note}
          </span>
        </span>
      )}
      {v === 1 && (
        <span className="absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
          <span
            className="block font-serif text-[15px] leading-[1.15]"
            style={{ color: fg }}
          >
            {item.name}
          </span>
          <span className="mt-1.5 block h-px w-8" style={{ background: fg, opacity: 0.4 }} />
          <span className="mt-1.5 block text-[8.5px] leading-none" style={{ color: dim }}>
            {item.category}
          </span>
        </span>
      )}
      {v === 2 && (
        <span className="absolute inset-0 p-2.5">
          <span
            className="inline-block rounded-[3px] px-1.5 py-[3px] text-[8px] leading-none"
            style={{ background: fg, color: dark ? '#f6f2e8' : '#1b1a18', opacity: 0.9 }}
          >
            {item.category}
          </span>
          <span
            className="absolute bottom-2.5 left-2.5 right-10 block font-serif text-[14px] leading-[1.2]"
            style={{ color: fg }}
          >
            {item.name}
          </span>
          <span
            className="absolute bottom-3 right-2.5 block w-7"
            style={{ height: 1, background: dim }}
          />
        </span>
      )}
      {v === 3 && (
        <span className="absolute inset-0 flex flex-col justify-between p-2.5">
          <span className="flex items-center justify-between">
            <span className="text-[8px] leading-none" style={{ color: dim }}>
              {item.category}
            </span>
            <span className="block h-[3px] w-3" style={{ background: fg, opacity: 0.5 }} />
          </span>
          <span>
            <span
              className="block font-serif text-[16px] leading-[1.1]"
              style={{ color: fg }}
            >
              {item.name}
            </span>
            <span
              className="mt-1 block h-[2px] w-10"
              style={{ background: fg, opacity: 0.35 }}
            />
          </span>
        </span>
      )}
    </span>
  )
}

export default function Styles({ state, actions, className }: StylesProps) {
  const styles = state?.styles ?? []
  const [cat, setCat] = useState<StyleCategory | 'all'>('all')

  const shown = useMemo(
    () => (cat === 'all' ? styles : styles.filter((s) => s.category === cat)),
    [styles, cat],
  )

  const pick = (style: StyleItem) => {
    const text = `画风用 ${style.name}`
    actions?.onPick?.(text, style)
  }

  return (
    <div
      className={cx('flex min-h-0 flex-1 flex-col gap-2.5', className)}
      data-testid="cinema-styles"
    >
      <header className="flex flex-none flex-col gap-2.5" data-testid="styles-head">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0">
            <h2
              className="mt-1 font-serif text-[20px] leading-tight text-ink"
              data-testid="styles-title"
            >
              先挑一套，再开整片
            </h2>
          </div>
        </div>
      </header>

      <div
        className="flex flex-none flex-wrap items-center gap-1.5"
        data-testid="styles-filters"
      >
        {CATS.map((c) => {
          const n =
            c.key === 'all' ? styles.length : styles.filter((s) => s.category === c.key).length
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => setCat(c.key)}
              aria-pressed={cat === c.key}
              data-testid={`styles-cat-${c.key}`}
              className={cx(
                'inline-flex h-7 items-center gap-1.5 rounded-[8px] border px-2.5 text-[11.5px] transition-colors',
                cat === c.key
                  ? 'border-[var(--stage-c-accent-line)] bg-[var(--stage-c-accent-soft)] text-[var(--stage-c-accent)]'
                  : 'border-transparent text-ink-2 hover:bg-[var(--stage-c-soft)]',
              )}
            >
              {c.label}
              <span className="num text-[10px] opacity-55">{n}</span>
            </button>
          )
        })}
      </div>

      <section className="instrument-panel relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="instrument-plate">
          <span>{styles.length ? '画风墙' : '还没有画风'}</span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-3" data-testid="styles-grid">
          <motion.div
            layout
            className="grid gap-2.5"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))' }}
          >
            {shown.map((s, i) => {
              return (
                <motion.button
                  key={s.id}
                  type="button"
                  // 不加 layout：封面图一进来卡片高度会从占位跳到 9:16，
                  // framer 的 layout 动画会把它抻成纵向几十倍，图跟着糊成一条。
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: Math.min(i, 12) * 0.014 }}
                  onClick={() => pick(s)}
                  data-testid={`style-${s.id}`}
                  data-in-use={s.inUse ? '1' : '0'}
                  className={cx(
                    // 母画风的封面是 9:16 的竖图，照原来的样子整张竖着放；
                    // self-start 让网格行高跟着这张卡的宽高比走，不被拉伸成内容高度。
                    'group relative aspect-[9/16] self-start overflow-hidden rounded-[10px] border text-left transition-transform',
                    s.inUse
                      ? 'border-[var(--stage-c-accent)]'
                      : 'border-[var(--stage-c-line)] hover:-translate-y-0.5',
                  )}
                  style={{ background: s.tone }}
                >
                  <Cover item={s} index={i} />

                  <span className="absolute right-1.5 top-1.5 flex items-center gap-1">
                    {s.inUse ? (
                      <span className="inline-flex h-[18px] items-center gap-1 rounded-[4px] bg-[var(--stage-c-accent)] px-1.5 text-[9px] leading-none text-white">
                        <Check size={8} strokeWidth={3} />
                        这条在用
                      </span>
                    ) : null}
                  </span>

                  <span
                    className="absolute inset-x-1.5 bottom-1.5 flex h-6 items-center justify-center gap-1 rounded-[5px] text-[10.5px] opacity-0 transition-opacity group-hover:opacity-100"
                    style={{
                      background: 'rgb(12 12 10 / 0.72)',
                      color: '#fff',
                      backdropFilter: 'blur(6px)',
                    }}
                  >
                    用这套
                    <ArrowUpRight size={11} />
                  </span>

                </motion.button>
              )
            })}
          </motion.div>
        </div>
      </section>
    </div>
  )
}
