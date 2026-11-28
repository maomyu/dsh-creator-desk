/**
 * 生图台的三页：素材 / 任务 / 原帖。
 *
 * 素材页留在插件自己的图墙与右侧规格面板里（茂宇要的那个版式），这里只搬任务和原帖；
 * 页签条也在这儿，三页共用。风格库和接口与密钥各有原来的入口，不在这块画布里再摆一遍。
 *
 * 界面上不出现仪器黑话：只说「张」「图」「风格」「放大」「参考图」。
 */
import { useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertCircle,
  ChevronDown,
  Clock3,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Plus,
  RefreshCw,
} from 'lucide-react'

/* ────────────────────────────── 类型 ────────────────────────────── */

export type ImageTab = 'assets' | 'tasks' | 'source'

export interface ImageFrame {
  id: string
  roundId: string
  /** 本轮里的第几张，从 1 开始 */
  index: number
  title: string
  tone: string
  ratio: string
  width: number
  height: number
  status: 'ready' | 'running' | 'failed'
  note?: string
  secs?: number
  /** 真图；没有真图时就用 tone 那块底色站个位 */
  url?: string
  /** 出这张时说的话 */
  prompt?: string
  /** 这张是放大出来的：记下原图，滑动对比才有得比 */
  upscaledFrom?: { tone: string; url?: string }
  /** 放大的倍数 */
  scale?: number
}

export interface ImageRound {
  id: string
  label: string
  when: string
  prompt: string
  count: number
  price: number
  styleName: string
  model: string
}

export interface ImageRef {
  id: string
  title: string
  tone: string
  url?: string
}

export interface ImageTask {
  id: string
  prompt: string
  status: 'running' | 'review' | 'failed'
  progress?: number
  when: string
  price: number
  roundId?: string
  roundLabel?: string
  error?: string
  tone?: string
}

export interface ImageSource {
  url?: string
  registered?: boolean
  account?: string
  day?: string
  ratio?: string
  use?: string
  note?: string
  colors?: string[]
}

export interface ImageState {
  tab?: ImageTab
  rounds?: ImageRound[]
  frames?: ImageFrame[]
  refs?: ImageRef[]
  refLimit?: number
  tasks?: ImageTask[]
  selectedId?: string
  activeRoundId?: string
  /** 后台还在出的那一批 */
  running?: { done: number; total: number; roundLabel: string }
  /** 出图前的报价 */
  quote?: {
    prompt: string
    count: number
    perImage: number
    model: string
    eta: string
    styleName: string
  }
  source?: ImageSource
}

export interface ImageActions {
  /** 换页签时叫一声，外面的面包屑跟着走 */
  onTab?: (tab: ImageTab) => void
  /** 把一句话写进对话 */
  onSay?: (text: string) => void
  /** 确认出图 */
  onGenerate?: (count: number) => void
  /** 改描述 */
  onRevise?: (text: string) => void
  /** 选一张继续改 */
  onPick?: (frame: ImageFrame, sentence: string) => void
  /** 放大 */
  onUpscale?: (frame: ImageFrame, scale: 2 | 4, mode: 'keep' | 'redraw') => void
  /** 存到本机：插件里走宿主导出，没有就走本地画布兜底 */
  onSaveFrame?: (frame: ImageFrame) => void
  onAddRef?: (file: File) => void
  onRemoveRef?: (ref: ImageRef) => void
  onRetryTask?: (task: ImageTask) => void
  onOpenTask?: (task: ImageTask) => void
  onAcceptTask?: (task: ImageTask) => void
  onDropTask?: (task: ImageTask) => void
  onRegisterSource?: (url: string, note: string) => Promise<void>
  onUseSource?: (url: string, note: string) => boolean
  onUploadSource?: (file: File) => void
}

export interface ImageProps {
  state?: ImageState
  actions?: ImageActions
  className?: string
}

/* ────────────────────────────── 小工具 ────────────────────────────── */

const cx = (...xs: Array<string | false | null | undefined>) =>
  xs.filter(Boolean).join(' ')

const yuan = (n: number) =>
  `¥${n % 1 === 0 ? n.toFixed(0) : n.toFixed(2)}`

/**
 * 一块画面：有真图就铺图，没有就用底色站个位。
 * 图永远铺满、裁掉多余的边，下面的底色在图片加载完之前先顶上。
 */
function Photo({
  url,
  tone,
  soft = true,
}: {
  url?: string
  tone?: string
  /** 再压一层高光，让没有真图的底色不像一块死色 */
  soft?: boolean
}) {
  return (
    <>
      <i aria-hidden className="absolute inset-0" style={{ background: tone ?? G.clay }} />
      {url ? (
        <img src={url} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      ) : null}
      {soft && (
        <i
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(90% 70% at 68% 14%, rgb(255 255 255 / 0.16), transparent 60%)',
          }}
        />
      )}
    </>
  )
}

const G = {
  clay: 'linear-gradient(155deg,#2b211c 0%,#6b4634 56%,#c99068 100%)',
  dusk: 'linear-gradient(155deg,#19222e 0%,#2f4b62 56%,#7fa5bf 100%)',
  moss: 'linear-gradient(155deg,#1d2620 0%,#36503f 56%,#82a68d 100%)',
  rust: 'linear-gradient(155deg,#2f1d18 0%,#6d3527 56%,#c26a4b 100%)',
  smoke: 'linear-gradient(155deg,#1f2229 0%,#3d4452 56%,#939bab 100%)',
  amber: 'linear-gradient(155deg,#2c2412 0%,#5d4a22 56%,#c6a25e 100%)',
  plum: 'linear-gradient(155deg,#241d28 0%,#4b3a58 56%,#a084b8 100%)',
  slate: 'linear-gradient(155deg,#192326 0%,#2d464b 56%,#78a0a8 100%)',
  rose: 'linear-gradient(155deg,#2a1d22 0%,#5c3a43 56%,#bb8591 100%)',
  sand: 'linear-gradient(155deg,#2b2618 0%,#6d6138 56%,#d6c08a 100%)',
  ink: 'linear-gradient(155deg,#141518 0%,#262a33 56%,#5b6270 100%)',
  jade: 'linear-gradient(155deg,#132420 0%,#22514a 56%,#65b09b 100%)',
} as const

const TABS: Array<{ key: ImageTab; label: string; hint: string }> = [
  { key: 'assets', label: '成果', hint: '查看和导出生成的图' },
  { key: 'tasks', label: '任务', hint: '在跑的、待核对的、没成的' },
  { key: 'source', label: '原帖', hint: '这份参考是从哪来的' },
]

/* ────────────────────────────── 小组件 ────────────────────────────── */

export function Tabs({
  tab,
  running,
  onTab,
}: {
  tab: ImageTab
  running?: ImageState['running']
  onTab: (t: ImageTab) => void
}) {
  return (
    <div className="flex items-center gap-1 border-b border-[var(--stage-c-line)] px-4 pt-3" role="tablist">
      {TABS.map((t) => {
        const on = t.key === tab
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => {
              onTab(t.key)
            }}
            data-testid={`image-tab-${t.key}`}
            data-on={on ? '1' : '0'}
            className={cx(
              'relative flex items-center gap-1.5 rounded-t-[8px] px-3 py-2 text-[12.5px] transition-colors',
              on ? 'text-ink' : 'text-ink-3 hover:text-ink-2',
            )}
          >
            {t.label}
            {t.key === 'tasks' && running && (
              <span className="num inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-[var(--stage-c-accent-soft)] px-1 text-[9.5px] text-[var(--stage-c-accent)]">
                {running.total - running.done}
              </span>
            )}
            {on && (
              <motion.i
                layoutId="image-tab-underline"
                className="absolute inset-x-2 -bottom-px h-[2px] rounded-full bg-[var(--stage-c-accent)]"
              />
            )}
          </button>
        )
      })}
    </div>
  )
}

/* ────────────────────────────── 任务页 ────────────────────────────── */

const TASK_HEAD: Record<ImageTask['status'], string> = {
  running: '在出的',
  review: '等你确认',
  failed: '没成的',
}

export function Tasks({ state, actions }: { state: ImageState; actions: ImageActions }) {
  const tasks = state.tasks ?? []
  const [filter, setFilter] = useState<'all' | ImageTask['status']>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, 'kept' | 'dropped'>>({})

  const shown = tasks.filter((t) => (filter === 'all' ? true : t.status === filter))
  const groups: ImageTask['status'][] = ['running', 'review', 'failed']

  return (
    <section aria-label="任务" className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--stage-c-line)] px-4 py-2.5">
        <div className="flex flex-wrap gap-1" role="group" aria-label="按任务状态筛选">
          {(
            [
              ['all', '全部'],
              ['running', '在出'],
              ['review', '待核对'],
              ['failed', '没成'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              data-testid={`task-filter-${k}`}
              data-on={filter === k ? '1' : '0'}
              className={cx(
                'rounded-full px-2 py-[3px] text-[10.5px]',
                filter === k
                  ? 'bg-[var(--stage-c-accent-soft)] text-[var(--stage-c-accent)]'
                  : 'text-ink-3 hover:text-ink-2',
              )}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div className="mb-3 grid grid-cols-3 gap-2">
          <div className="rounded-[9px] border border-[var(--stage-c-line)] bg-[var(--stage-c-surface)] px-3 py-2">
            <p className="text-[9.5px] text-ink-3">花了</p>
            <p className="num mt-1 text-[13px] text-ink">
              {tasks.some((t) => t.price > 0)
                ? yuan(tasks.reduce((n, t) => n + (t.status === 'failed' ? 0 : t.price), 0))
                : '按接口计费'}
            </p>
          </div>
        </div>

        {groups
          .filter((g) => filter === 'all' || filter === g)
          .map((g) => {
            const rows = shown.filter((t) => t.status === g)
            if (rows.length === 0) return null
            return (
              <div key={g} className="mb-4">
                <p className="mb-1.5 text-[10.5px] text-ink-3">{TASK_HEAD[g]}</p>
                <div className="flex flex-col gap-1.5">
                  {rows.map((t) => (
                    <div
                      key={t.id}
                      data-testid={`task-${t.id}`}
                      className="rounded-[10px] border border-[var(--stage-c-line)] bg-[var(--stage-c-surface)] px-3 py-2"
                    >
                      <div className="flex items-start gap-2.5">
                        <span
                          className="mt-0.5 h-8 w-8 flex-none rounded-[5px]"
                          style={{ background: t.tone ?? G.smoke }}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11.5px] text-ink">{t.prompt}</p>
                          <p className="num mt-0.5 flex items-center gap-1.5 text-[9.5px] text-ink-3">
                            <Clock3 size={9} />
                            {t.when}
                            <span>·</span>
                            {t.price > 0 ? yuan(t.price) : '按接口计费'}
                            {t.roundLabel && (
                              <>
                                <span>·</span>
                                <span className="truncate">{t.roundLabel}</span>
                              </>
                            )}
                          </p>

                          {g === 'running' && (
                            <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-[var(--stage-c-soft)]">
                              <motion.i
                                className="block h-full rounded-full bg-[var(--stage-c-accent)]"
                                initial={{ width: '0%' }}
                                animate={{ width: `${t.progress ?? 40}%` }}
                                transition={{ duration: 0.6, ease: 'easeOut' }}
                              />
                            </div>
                          )}

                          {g === 'failed' && t.error && (
                            <p className="mt-1 inline-flex items-center gap-1 text-[10px] text-[#b4462b]">
                              <AlertCircle size={9} />
                              {t.error}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-none items-center gap-1">
                          {g === 'running' && (
                            <span className="num text-[10px] text-ink-3">{t.progress ?? 40}%</span>
                          )}
                          {g === 'review' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setDone((m) => ({ ...m, [t.id]: 'kept' }))
                                  actions.onAcceptTask?.(t)
                                }}
                                data-testid={`task-keep-${t.id}`}
                                className="rounded-[6px] bg-[var(--stage-c-accent)] px-2 py-[3px] text-[10px] text-[var(--iw-on-accent)]"
                              >
                                收下
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDone((m) => ({ ...m, [t.id]: 'dropped' }))
                                  actions.onDropTask?.(t)
                                }}
                                className="rounded-[6px] border border-[var(--stage-c-line-2)] px-2 py-[3px] text-[10px] text-ink-3"
                              >
                                不要
                              </button>
                            </>
                          )}
                          {g === 'failed' && (
                            <button
                              type="button"
                              onClick={() => {
                                actions.onRetryTask?.(t)
                              }}
                              data-testid={`task-retry-${t.id}`}
                              className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--stage-c-line-2)] px-2 py-[3px] text-[10px] text-ink-2"
                            >
                              <RefreshCw size={9} />
                              重来
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setOpen((v) => (v === t.id ? null : t.id))
                              actions.onOpenTask?.(t)
                            }}
                            data-testid={`task-open-${t.id}`}
                            className="inline-flex items-center gap-0.5 rounded-[6px] px-1.5 py-[3px] text-[10px] text-ink-3 hover:text-ink-2"
                          >
                            看原任务
                            <ChevronDown
                              size={9}
                              className={cx('transition-transform', open === t.id && 'rotate-180')}
                            />
                          </button>
                        </div>
                      </div>

                      {done[t.id] && (
                        <p className="mt-1 text-[10px] text-[var(--stage-c-accent)]">
                          {done[t.id] === 'kept' ? '收下了，已经在素材里' : '不要了，这一张不再保留'}
                        </p>
                      )}

                      <AnimatePresence>
                        {open === t.id && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.18 }}
                            className="overflow-hidden"
                          >
                            <dl
                              data-testid={`task-origin-${t.id}`}
                              className="mt-2 grid grid-cols-[64px_1fr] gap-x-3 gap-y-1 border-t border-[var(--stage-c-line)] pt-2"
                            >
                              <dt className="text-[10px] text-ink-3">原任务</dt>
                              <dd className="num text-[10px] text-ink-2">{t.id.toUpperCase()}</dd>
                              <dt className="text-[10px] text-ink-3">在这儿</dt>
                              <dd className="text-[10px] text-ink-2">
                                素材页 → {t.roundLabel ?? '这一轮'}
                              </dd>
                            </dl>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}

        {shown.length === 0 && (
          <p className="py-10 text-center text-[11.5px] text-ink-3">这一栏是空的。</p>
        )}
      </div>
    </section>
  )
}

/* ────────────────────────────── 原帖页 ────────────────────────────── */

export function Source({ state, actions, onTab }: { state: ImageState; actions: ImageActions; onTab: (t: ImageTab) => void }) {
  const src = state.source ?? null
  const refs = state.refs ?? []
  const postLink = src?.url && /^https?:\/\//i.test(src.url) ? src.url : ''
  const [url, setUrl] = useState(src?.url ?? '')
  const [note, setNote] = useState(src?.note ?? '')
  const [registering, setRegistering] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  return (
    <section aria-label="原帖" className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <article aria-label="原帖信息" className="rounded-[11px] border border-[var(--stage-c-line)] bg-[var(--stage-c-surface)] p-3">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--stage-c-soft)] text-ink-3">
              <Link2 size={11} />
            </span>
            <p className="text-[11.5px] text-ink">{src?.account ?? '还没登记'}</p>
            {src?.day && <span className="num text-[10px] text-ink-3">{src.day}</span>}
            {postLink && (
              <a
                href={postLink}
                target="_blank"
                rel="noreferrer"
                data-testid="source-open"
                className="ml-auto inline-flex items-center gap-1 text-[10.5px] text-[var(--stage-c-accent)]"
              >
                打开原帖
                <ExternalLink size={10} />
              </a>
            )}
          </div>
          {src?.url && <p className="tc mt-2 break-all text-[10px] text-ink-3">{src.url}</p>}
          {src?.note && <p className="mt-2 font-serif text-[12px] leading-[1.6] text-ink-2">{src.note}</p>}

          {(src?.colors?.length || src?.ratio || src?.use) && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {src.colors?.length ? <span className="text-[10px] text-ink-3">主色</span> : null}
              {(src.colors ?? []).map(color => (
                <span
                  key={color}
                  className="h-4 w-4 rounded-[4px] border border-black/5"
                  style={{ background: color }}
                  title={color}
                />
              ))}
              {src.ratio && <span className="num text-[10px] text-ink-3">比例 {src.ratio}</span>}
              {src.use && <span className="text-[10px] text-ink-3">用途 {src.use}</span>}
            </div>
          )}

          {src?.registered && postLink && (
            <button
              type="button"
              onClick={() => {
                if (actions.onUseSource?.(postLink, src.note || '') !== false) onTab('assets')
              }}
              className="mt-3 flex items-center gap-1.5 rounded-[7px] border border-[var(--stage-c-line)] px-2 py-[5px] text-[10.5px] text-ink-2 hover:border-[var(--stage-c-accent-line)]"
            >
              <ImageIcon size={10} />
              照着这份出一组
            </button>
          )}

          <div className="mt-3 border-t border-[var(--stage-c-line)] pt-2.5">
            <p className="text-[10.5px] text-ink-3">参考图 {refs.length} 张</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {refs.map((r) => (
                <span
                  key={r.id}
                  className="relative block h-12 w-12 overflow-hidden rounded-[6px] border border-[var(--stage-c-line)]"
                  style={{ background: r.tone }}
                  title={r.title}
                >
                  <Photo url={r.url} tone={r.tone} soft={false} />
                </span>
              ))}
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                data-testid="source-upload"
                className="grid h-12 w-12 place-items-center rounded-[6px] border border-dashed border-[var(--stage-c-line-2)] text-ink-3 hover:border-[var(--stage-c-accent-line)] hover:text-[var(--stage-c-accent)]"
              >
                <Plus size={12} />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) actions.onUploadSource?.(f)
                  e.currentTarget.value = ''
                }}
                name="Image-5"
              />
            </div>
            <p className="mt-2 text-[9.5px] leading-[1.5] text-ink-3">
              链接只做登记，参考图请本地上传。图不会被复制进作品，只拿来当参考。
            </p>
          </div>
        </article>

        <div className="mt-3 rounded-[11px] border border-[var(--stage-c-line)] bg-[var(--stage-c-surface)] p-3">
          <p className="text-[11px] text-ink">登记一条新的</p>
          <div className="mt-1.5 flex gap-1.5">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="把原帖的链接粘在这"
              data-testid="source-url"
              className="min-w-0 flex-1 rounded-[7px] border border-[var(--stage-c-line-2)] px-2 py-1 text-[11.5px] text-ink outline-none focus:border-[var(--stage-c-accent)]"
              name="source-url"
            />
            <button
              type="button"
              disabled={registering}
              onClick={async () => {
                setRegistering(true)
                try {
                  await actions.onRegisterSource?.(url, note)
                } finally {
                  setRegistering(false)
                }
              }}
              data-testid="source-register"
              className="flex-none rounded-[7px] bg-[var(--stage-c-ink)] px-2.5 text-[11px] text-[var(--stage-c-canvas)]"
            >
              登记
            </button>
          </div>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="记一句为什么留它，比如「标题压在左上角，想照着做」"
            data-testid="source-note"
            className="mt-1.5 w-full resize-none rounded-[7px] border border-[var(--stage-c-line-2)] px-2 py-1 text-[11px] leading-[1.5] text-ink outline-none focus:border-[var(--stage-c-accent)]"
            name="source-note"
          />
        </div>
      </div>
    </section>
  )
}

/** 把这一张按原尺寸画出来，存成 PNG。原型里没有真图，就用它的底色。 */
