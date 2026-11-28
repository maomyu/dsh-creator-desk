import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, PenLine, Radar, Scissors, Sparkles } from 'lucide-react'

/* ══════════════════════════════════════════════════════════════════════
   自媒体 · 选题
   ──────────────────────────────────────────────────────────────────────
   一张桌子上摊着还没写的篇目：自己记下的、雷达捞回来的、拆了一半的。
   顶上那句话打回车就直接落成一张卡，不经过模型，也不用挑分类。
   点一张卡，它会进到对话那句正在写的话里去。
   纯展示：卡片与分类都从 props 来，动作全走回调。
   ══════════════════════════════════════════════════════════════════════ */

/** 一张选题卡从哪来：雷达 / 自己记的 / 拆别人那条 */
export type TopicSource = 'radar' | 'idea' | 'breakdown'

/** 雷达选题的根据：第几条样本、叫什么、当时多少赞 */
export type TopicSample = {
  /** 样本在雷达里的名次，卡片上写「02」这种两位 */
  rank: number
  title: string
  /** 带单位的中文数字，比如 12.4 万赞 */
  stat?: string
}

export type Topic = {
  id: string
  /** 这一篇的题目 */
  title: string
  /** 一句话切入点，就一张卡的分量 */
  note?: string
  source: TopicSource
  /** 来自雷达的卡必须写清楚依据哪几条 */
  samples?: TopicSample[]
  /** 记下的时间，写「周三下午」这种 */
  at?: string
  /** 打算写多少字 */
  words?: number
  /** 已经动笔了 */
  written?: boolean
  /** 已经拆过了 */
  broken?: boolean
  /** 这条卡是拆解本身，不是待写的灵感 */
  study?: boolean
}

/** 顶上四个分类：待写是总览，其余按来处分 */
export type TopicFilter = 'todo' | TopicSource

export type TopicsState = {
  /** 选题卡；不传就用页面里自带的几条 */
  topics?: Topic[]
  /** 当前分类；不传就用本地状态 */
  filter?: TopicFilter
  /** 输入框里还没回车的那句 */
  draft?: string
  /** 读选题箱失败的原因；有它就别说「还没有选题」 */
  error?: string
}

export type TopicsActions = {
  /** 回车记下。不经过模型，原话进箱子 */
  onCapture?: (text: string) => void
  /** 点卡片：把这条送进对话输入框 */
  onAsk?: (topic: Topic) => void
  /** 先拆解 */
  onBreakdown?: (topic: Topic) => void
  /** 写这篇 */
  onWrite?: (topic: Topic) => void
  /** 换分类 */
  onFilter?: (filter: TopicFilter) => void
  /** 在选题箱对话里找样本。 */
  onRadar?: () => void
  /** 读取失败后重试 */
  onRetry?: () => void
}

export type TopicsProps = {
  state?: TopicsState
  actions?: TopicsActions
  className?: string
}

/* ── 分类 ─────────────────────────────────────────────────────────── */

const TABS: { key: TopicFilter; label: string }[] = [
  { key: 'todo', label: '待写' },
  { key: 'radar', label: '来自雷达' },
  { key: 'idea', label: '灵感' },
  { key: 'breakdown', label: '拆解' },
]

const SOURCE_META: Record<
  TopicSource,
  { label: string; Icon: typeof Radar; fg: string; bg: string; bd: string }
> = {
  radar: {
    label: '来自雷达',
    Icon: Radar,
    fg: 'var(--stage-acc-radar)',
    bg: 'var(--stage-acc-radar-soft)',
    bd: 'var(--stage-acc-radar-line)',
  },
  idea: {
    label: '灵感',
    Icon: Sparkles,
    fg: 'var(--stage-c-accent)',
    bg: 'var(--stage-c-accent-soft)',
    bd: 'var(--stage-c-accent-line)',
  },
  breakdown: {
    label: '拆解',
    Icon: Scissors,
    fg: 'var(--stage-c-ink-2)',
    bg: 'var(--stage-c-soft)',
    bd: 'var(--stage-c-line)',
  },
}

/* ── 页面自带的一桌卡（接上数据后整组被 props 覆盖） ───────────────── */

export const SAMPLE_TOPICS: Topic[] = [
  {
    id: 't-radar-1',
    source: 'radar',
    title: '为什么一下班，脑子就关机了',
    note: '三条爆款都绕开了「怎么更努力」，只讲怎么恢复。这个口子还没人认真填。',
    at: '周三下午',
    words: 900,
    samples: [
      { rank: 2, title: '下班后 30 秒复习法', stat: '12.4 万赞' },
      { rank: 5, title: '凌晨一点，我把电脑合上了', stat: '8.7 万赞' },
      { rank: 9, title: '工资条只露出一角', stat: '6.1 万赞' },
    ],
  },
  {
    id: 't-radar-2',
    source: 'radar',
    title: '三十秒能做完的事，先做三秒',
    note: '样本里被收藏最多的一句。单独摊开写，能写成一篇很短的东西。',
    at: '周三下午',
    words: 700,
    samples: [
      { rank: 2, title: '下班后 30 秒复习法', stat: '12.4 万赞' },
      { rank: 7, title: '把一天拆成三个十五分钟', stat: '4.9 万赞' },
    ],
  },
  {
    id: 't-idea-1',
    source: 'idea',
    title: '通勤路上的四十分钟，被谁拿走了',
    note: '早上八点的车厢里，所有人都在刷同一条视频。我想写这个画面。',
    at: '周一早上',
    words: 800,
  },
  {
    id: 't-idea-2',
    source: 'idea',
    title: '把手机放到另一个房间，然后呢',
    note: '很多人做到了这一步，第二天又把它拿回来了。中间那一晚发生了什么。',
    at: '周一晚上',
    words: 600,
  },
  {
    id: 't-breakdown-1',
    source: 'breakdown',
    title: '拆：一条 43 万赞的独居 vlog',
    note: '钩子在前三秒就把结论说完了，中段全靠环境音撑着。想拆它的节奏。',
    at: '昨天',
    words: 1000,
  },
  {
    id: 't-idea-3',
    source: 'idea',
    title: '我不再给每件事都定一个目标',
    note: '没有目标的那半个月，反而做完得最多。有点反常识，值得写。',
    at: '上周五',
    words: 750,
  },
  {
    id: 't-radar-3',
    source: 'radar',
    title: '独居的人，晚上都在做什么',
    note: '四条样本的评论区被问得最多的一个问题，正片里反而没有回答。',
    at: '上周四',
    words: 850,
    samples: [
      { rank: 1, title: '一个人的第 437 天', stat: '52.6 万赞' },
      { rank: 4, title: '我把客厅的灯换掉了', stat: '9.3 万赞' },
      { rank: 6, title: '晚上十点，楼下便利店', stat: '7.2 万赞' },
      { rank: 12, title: '独居第三年，我学会了做饭', stat: '3.8 万赞' },
    ],
  },
]

/* ── 小件 ─────────────────────────────────────────────────────────── */

const pad2 = (n: number) => String(n).padStart(2, '0')

/** 一条一条的样本，来自雷达的卡才有 */
function SampleBasis({ samples }: { samples: TopicSample[] }) {
  const shown = samples.slice(0, 3)
  return (
    <div
      className="rounded-[10px] border px-2.5 py-2"
      style={{ borderColor: 'var(--stage-c-line)', background: 'color-mix(in oklab, var(--stage-c-soft) 62%, transparent)' }}
    >
      <div className="mb-1.5 flex items-baseline gap-1.5">
        <span className="text-[10.5px] text-ink-3">依据这几条样本</span>
      </div>
      <ul className="flex flex-col gap-1">
        {shown.map((s) => (
          <li key={s.rank} className="flex items-baseline gap-2 text-[11.5px] leading-[1.5]">
            <span className="shrink-0 tabular-nums text-ink-3">{pad2(s.rank)}</span>
            <span className="min-w-0 truncate text-ink-2">{s.title}</span>
            {s.stat ? (
              <span className="ml-auto shrink-0 tabular-nums text-ink-3">{s.stat}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 一张选题卡 */
function TopicCard({
  topic,
  onAsk,
  onBreakdown,
  onWrite,
}: {
  topic: Topic
  onAsk?: (topic: Topic) => void
  onBreakdown?: (topic: Topic) => void
  onWrite?: (topic: Topic) => void
}) {
  const meta = SOURCE_META[topic.source]
  const { Icon } = meta
  const ask = () => onAsk?.(topic)

  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={`${topic.title}，点一下放进对话`}
      onClick={ask}
      onKeyDown={(e) => {
        // 键盘落在卡片里的按钮上时，回车 / 空格是按钮自己的事，别再当成点卡片。
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          ask()
        }
      }}
      className="group/card flex cursor-pointer flex-col gap-2.5 rounded-[14px] border border-line bg-surface p-3.5 text-left outline-none transition-[box-shadow,border-color,transform] duration-200 hover:-translate-y-[1px] focus-visible:-translate-y-[1px] focus-visible:border-[var(--stage-c-accent)]"
      style={{ boxShadow: 'var(--stage-sh-flat)' }}
      data-testid="topic-card"
    >
      <div className="flex items-center gap-2">
        <span
          className="inline-flex items-center gap-1 rounded-full border px-1.5 py-[2px] text-[10.5px] font-medium"
          style={{ color: meta.fg, background: meta.bg, borderColor: meta.bd }}
        >
          <Icon size={10} strokeWidth={2.2} />
          {meta.label}
        </span>
        {topic.written ? (
          <span className="text-[10.5px] text-ink-3">已经动笔</span>
        ) : null}
        <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-ink-3">{topic.at}</span>
      </div>

      <div>
        <h3 className="font-serif text-[16px] font-semibold leading-[1.4] tracking-tight text-ink">
          {topic.title}
        </h3>
        {topic.note ? (
          <p className="mt-1 line-clamp-3 text-[12px] leading-[1.68] text-ink-2">{topic.note}</p>
        ) : null}
      </div>

      {topic.samples?.length ? <SampleBasis samples={topic.samples} /> : null}

      <div className="mt-auto flex items-center gap-2 pt-0.5">
        <button
          type="button"
          data-testid="topic-breakdown"
          onClick={(e) => {
            e.stopPropagation()
            onBreakdown?.(topic)
          }}
          className="rounded-full border border-line px-2.5 py-[5px] text-[11.5px] text-ink-2 transition-colors hover:border-ink-3 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          先拆解
        </button>
        <button
          type="button"
          data-testid="topic-write"
          onClick={(e) => {
            e.stopPropagation()
            onWrite?.(topic)
          }}
          className="inline-flex items-center gap-1 rounded-full px-3 py-[5px] text-[11.5px] font-medium transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          style={{ background: 'var(--stage-c-accent)', color: 'var(--stage-c-surface)' }}
        >
          写这篇
          <ArrowRight size={11.5} strokeWidth={2.4} />
        </button>
        <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-ink-3">
          {topic.words ? `${topic.words} 字` : ''}
        </span>
      </div>
    </article>
  )
}

/* ── 主页 ─────────────────────────────────────────────────────────── */

export default function Topics({ state, actions = {}, className = '' }: TopicsProps) {
  const [localFilter, setLocalFilter] = useState<TopicFilter>('todo')
  const [draft, setDraft] = useState(state?.draft ?? '')
  const [captured, setCaptured] = useState<Topic[]>([])
  const [flash, setFlash] = useState<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const filter = state?.filter ?? localFilter
  const base = state?.topics ?? SAMPLE_TOPICS
  // 没接上 onCapture 的时候（单独看这一页），记下的句子留在本地，照样成卡
  const topics = useMemo(
    () => (captured.length && !actions.onCapture ? [...captured, ...base] : base),
    [base, captured, actions.onCapture],
  )

  useEffect(() => {
    return () => {
      if (flashTimer.current) clearTimeout(flashTimer.current)
    }
  }, [])

  const say = (text: string) => {
    setFlash(text)
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(null), 2200)
  }

  const counts = useMemo(() => {
    const todo = topics.filter((t) => !t.written && !t.study).length
    const bySource = (s: TopicSource) => topics.filter((t) => t.source === s).length
    return { todo, radar: bySource('radar'), idea: bySource('idea'), breakdown: bySource('breakdown') }
  }, [topics])

  const shown = useMemo(() => {
    if (filter === 'todo') return topics.filter((t) => !t.written && !t.study)
    return topics.filter((t) => t.source === filter)
  }, [topics, filter])

  const countOf = (key: TopicFilter) =>
    key === 'todo' ? counts.todo : key === 'radar' ? counts.radar : key === 'idea' ? counts.idea : counts.breakdown

  const pick = (key: TopicFilter) => {
    if (!state?.filter) setLocalFilter(key)
    actions.onFilter?.(key)
  }

  const capture = async () => {
    const text = draft.trim()
    if (!text) return
    if (actions.onCapture) {
      // 存进箱子以后才清空；没存上就留着原话，别让人以为自己记下了。
      try {
        await actions.onCapture(text)
        setDraft('')
        say('记下了')
      } catch (e) {
        say(`没记上：${(e as Error)?.message || '稍后再试。'}`)
      }
      return
    }
    setDraft('')
    setCaptured((prev) => [
      {
        id: `local-${Date.now()}`,
        source: 'idea' as const,
        title: text,
        at: '刚刚',
        note: '刚记下的，还没想好从哪个角度写。',
      },
      ...prev,
    ])
    if (filter !== 'todo' && filter !== 'idea') setLocalFilter('todo')
    say('记下了')
  }

  const emptyText = state?.error
    ? `选题箱没打开：${state.error}`
    : filter === 'radar'
      ? '还没有从样本整理出的选题。可以在对话里找样本。'
      : filter === 'breakdown'
        ? '还没有拆解。可以在对话里挑一条样本来拆。'
        : filter === 'idea'
          ? '还没记下灵感。在上面写一句，回车就记下了。'
          : '还没有待写的选题。在上面记一句，或者在对话里找样本。'
  const emptyRadar = !state?.error && filter !== 'idea'

  return (
    <section className={`flex h-full min-h-0 flex-col gap-3 ${className}`} data-testid="topics-bench">
      {/* 记一句 */}
      <div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void capture()
          }}
        >
          <div
            className="flex items-center gap-2.5 rounded-[13px] border border-line bg-surface px-3 py-2 transition-colors focus-within:border-accent"
            style={{ boxShadow: 'var(--stage-sh-flat)' }}
          >
            <PenLine size={13.5} className="shrink-0 text-ink-3" aria-hidden="true" />
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="写一句灵感，回车记下"
              aria-label="写一句灵感，回车记下"
              data-testid="topic-capture"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
            />
            {flash && (
              <span className="shrink-0 text-[10.5px] text-ink-3" data-testid="topic-capture-flash">
                {flash}
              </span>
            )}
            <button
              type="submit"
              disabled={!draft.trim()}
              className="shrink-0 rounded-full px-2.5 py-[3px] text-[11px] font-medium transition-opacity disabled:opacity-35"
              style={{ background: 'var(--stage-c-accent)', color: 'var(--stage-c-surface)' }}
            >
              记下
            </button>
          </div>
        </form>
      </div>

      {/* 分类 */}
      <div
        role="tablist"
        aria-label="选题分类"
        className="flex flex-wrap items-center gap-y-1 border-b border-line"
      >
        {TABS.map((tab) => {
          const active = filter === tab.key
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => pick(tab.key)}
              className={`relative px-2.5 pb-2 pt-1 text-[12.5px] transition-colors focus-visible:outline-none ${
                active ? 'font-semibold text-ink' : 'text-ink-3 hover:text-ink-2'
              }`}
            >
              {tab.label}
              <span className="ml-1 text-[10.5px] font-normal tabular-nums text-ink-3">{countOf(tab.key)}</span>
              {active ? (
                <span
                  className="absolute inset-x-2 -bottom-px h-[2px] rounded-full"
                  style={{ background: 'var(--stage-c-accent)' }}
                />
              ) : null}
            </button>
          )
        })}
      </div>

      {/* 卡 */}
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pb-2">
        {shown.length ? (
          <div
            className="grid gap-2.5 pr-0.5"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(288px, 1fr))', alignItems: 'start' }}
          >
            {shown.map((topic) => (
              <TopicCard
                key={topic.id}
                topic={topic}
                onAsk={actions.onAsk}
                onBreakdown={actions.onBreakdown}
                onWrite={actions.onWrite}
              />
            ))}
          </div>
        ) : (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-line text-center" data-testid="topics-empty">
            <p className="max-w-[420px] px-4 text-[11.5px] leading-[1.7] text-ink-3" data-testid="topics-empty-text">
              {emptyText}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {state?.error ? (
                <button
                  type="button"
                  data-testid="topics-empty-retry"
                  onClick={() => actions.onRetry?.()}
                  className="rounded-full border border-line px-3 py-1 text-[11.5px] text-ink-2 transition-colors hover:border-ink-3 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  再读一次
                </button>
              ) : null}
              {emptyRadar ? (
                <button
                  type="button"
                  data-testid="topics-empty-radar"
                  onClick={() => actions.onRadar?.()}
                  className="rounded-full bg-[var(--stage-c-accent)] px-3 py-1 text-[11.5px] font-medium text-[var(--stage-c-surface)] transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  在对话里找样本
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
