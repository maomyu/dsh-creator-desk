import { registerRelatedStudio } from './studios/related-navigation.js'
import { applyStudioClients } from './studios/client.jsx'
import { DraftWelcome } from './week.jsx'
import { createPortal } from 'react-dom'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PACKAGE, SERVICE, descriptors } from './typert.js'
import css from './styles.css'
import { links, useOpenLink } from './links.js'
import { installToolCards, LEGACY_CARD_TOOLS } from './tool-cards.jsx'
import { installSidebarMask } from './sidebar-mask.js'
import { WorkbenchPages, primeObject } from './tabs.jsx'
import { createDock } from './dock.js'
import { putInComposer, waitForComposer } from './native-input.js'
import { createComposerDrafts, defaultStorage, readDraft } from './composer-draft.js'
import { bindPageSignal, consumePageSignal, installBridge } from './entry/bridge.js'
import { DeskTable, openTableChat } from './tabletop/DeskTable.jsx'
import tabletopCss from './tabletop/tabletop.css'
import studioResultsCss from './studios/result-views.css'
import folioCss from './stage/styles/folio.css'
import boarduiCss from './boardui/boardui.css'
import boardCss from './shell/desk-board.css'
import { Boundary } from './shell/boundary.jsx'
import { watchPresence } from './shell/dom-changes.js'
import { WorkbenchComposer } from './shell/composer.jsx'
import { WorkbenchSlash } from './shell/composer-slash.jsx'
import { createDeskSkillSource, pickText, skillCandidate } from './shell/skill-source.js'
import { createSkillItemsLoader } from './shell/skill-items.js'
import { watchNotices } from './shell/notifications.js'
import { advanceProgress, directoryActivity, indexedRows } from './session-progress.js'
import { SHOW_RECEIPT, WorkbenchReceipt, watchWorkbenchAgentLabels, watchWorkbenchAnswers, watchWorkbenchReceipts } from './shell/receipt.jsx'
import theme from './shell/theme.css'
import askTheme from './shell/ask.css'
import { reviewSummary } from './review-summary.js'
import { FORMS, WAYS } from './flow.js'
import resultCss from './result.css'
import prototypeTheme from './shell/prototype.css'
import prototypeResults from './prototype-results.css'
import stageCss from './stage/styles/generated.css'
import { DeskStage } from './stage/DeskStage.jsx'
import { watchVisible } from './stage/visible-refresh.js'
import { findCanvasTarget, scrollCanvasPart } from './stage/canvas-target.js'
import { DESK_START_PAGE, deskPages, paneMode } from './pane-mode.js'

const MODE = { replicate: '复刻', imitate: '仿写', rewrite: '改写', original: '原创' }
const POLL_MS = 900

const Svg = ({ size = 16, children, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{children}</svg>
)
export const DeskMark = ({ size = 16 }) => <Svg size={size}><path d="M4 16h3.6l8.2-8.2-3.6-3.6L4 12.4z" /><path d="m11 5.4 3.6 3.6" /></Svg>
const IconUp = (p) => <Svg {...p} strokeWidth="1.9"><path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9" /></Svg>
const IconStop = (p) => <Svg {...p}><rect x="5.5" y="5.5" width="9" height="9" rx="2" fill="currentColor" stroke="none" /></Svg>
const IconUndo = (p) => <Svg {...p}><path d="M7 6 3.8 9.2 7 12.4" /><path d="M4 9.2h7.4a4.6 4.6 0 0 1 0 9.2H9" /></Svg>
const IconRedo = (p) => <Svg {...p}><path d="m13 6 3.2 3.2L13 12.4" /><path d="M16 9.2H8.6a4.6 4.6 0 0 0 0 9.2H11" /></Svg>
const IconCheck = (p) => <Svg {...p} strokeWidth="2.2"><path d="m5 10.4 3.3 3.2 6.7-7.1" /></Svg>
const IconChev = (p) => <Svg {...p}><path d="m6 8 4 4 4-4" /></Svg>
const IconArrow = (p) => <Svg {...p}><path d="M4.5 10h11M11 5.5l4.5 4.5-4.5 4.5" /></Svg>
const IconPanel = (p) => <Svg {...p}><rect x="3" y="4" width="14" height="12" rx="2.2" /><path d="M8 4v12" /></Svg>
const IconBack = (p) => <Svg {...p}><path d="m12 4.5-5.5 5.5 5.5 5.5" /></Svg>
const cx = (...p) => p.filter(Boolean).join(' ')
const compact = (n) => (!Number.isFinite(n) ? '—' : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '') + ' 万' : n.toLocaleString('zh-CN'))

// A whole link, query string included (a Xiaohongshu note opens only with its ?xsec_token…).
const URL_RE = /(https?:\/\/[^\s<>()（）「」，。！？、；"']+[^\s<>()（）「」，。！？、；"'.,;:!?])/g
function Linked({ text, k }) {
  const openLink = useOpenLink()
  const parts = String(text).split(URL_RE)
  return parts.map((p, i) => (i % 2 ? <a key={k + 'u' + i} href={p} className="md-link" title={p} onClick={(e) => { e.preventDefault(); openLink(p) }}>{p.length > 64 ? p.slice(0, 48) + '…' + p.slice(-10) : p}</a> : p))
}

export function Prose({ text }) {
  const LIST = /^\s*([-*•]|\d+[.)、])\s+/
  const inline = (s, k) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, j) => (p.startsWith('**') ? <strong key={k + j}>{p.slice(2, -2)}</strong> : p.startsWith('`') ? <code key={k + j}>{p.slice(1, -1)}</code> : <Linked key={k + j} k={k + j} text={p} />))
  // A block may open with a sentence and continue with a list; render each run as what it is.
  const runs = []
  for (const block of String(text || '').split(/\n{2,}/)) {
    for (const line of block.split('\n')) {
      const isList = LIST.test(line)
      const last = runs[runs.length - 1]
      if (last && last.list === isList && !last.closed) last.lines.push(line)
      else runs.push({ list: isList, lines: [line] })
    }
    if (runs.length) runs[runs.length - 1].closed = true
  }
  return (
    <div className="md-prose">
      {runs.map((r, i) => r.list
        ? <ul key={i}>{r.lines.map((l, j) => <li key={j}>{inline(l.replace(LIST, ''), `${i}-${j}-`)}</li>)}</ul>
        : <p key={i}>{r.lines.map((l, j) => <React.Fragment key={j}>{j ? <br /> : null}{inline(l.replace(/^#+\s*/, ''), `${i}-${j}-`)}</React.Fragment>)}</p>)}
    </div>
  )
}

/* ───────────── the desk ───────────── */

/** 选题箱 · 成稿 · 排期 · 复盘 的数据和页面：在工作台右侧（5a 第 3 项）和旧的独立面板里共用。 */
export function DeskPages({ api, dock, open, suggest, pollMs = 3000 }) {
  const [data, setData] = useState(null)
  const [toast, setToast] = useState('')
  const say = useCallback((t) => { setToast(t); clearTimeout(say.t); say.t = setTimeout(() => setToast(''), 2800) }, [])
  const reader = useMemo(() => ({pending:null, generation:0, signature:'', live:false}), [api])
  const reload = useCallback(async (afterWrite = false) => {
    if (afterWrite) {
      reader.generation++
      await reader.pending?.catch(() => {})
    }
    if (!reader.live || reader.pending) return reader.pending
    const generation = reader.generation
    reader.pending = api({op:'overview', surface:'stage'}).then(overview => {
      if (!reader.live || reader.generation !== generation) return
      const { works, rules, assistantId } = overview
      const drafts = overview.drafts?.map(({id, form, kinds}) => ({id, form, kinds}))
      const next = {works, rules, drafts, assistantId}
      const signature = JSON.stringify(next)
      if (reader.signature === signature) return
      reader.signature = signature
      setData(next)
    }).finally(() => { reader.pending = null })
    return reader.pending
  }, [api, reader])
  useEffect(() => {
    reader.live = true
    let first = true
    const stop = watchVisible(async () => {
      try { await reload() } catch (error) { if (first && reader.live) say(error.message) }
      first = false
    }, pollMs)
    return () => { reader.live = false; stop(); clearTimeout(say.t) }
  }, [reload, reader, say, pollMs])
  const pane = useMemo(() => suggest ? { suggest } : null, [suggest])
  return <PaneContext.Provider value={pane}>
    <Review api={api} data={data} reload={reload} say={say} dock={dock} />
    <div className={cx('md-toast', toast && 'md-on')} role="status">{toast}</div>
  </PaneContext.Provider>
}

/** 在工作台右侧时：页面上的按钮往原生输入框写一句，而不是另开助理对话。 */
const PaneContext = React.createContext(null)

/* ───────────── 复盘 ───────────── */

function ReviewTrend({ works }) {
  const recent = works.slice(0, 12).reverse()
  const ceiling = Math.max(1, ...recent.map(w => w.views || 0))
  let connected = false, path = ''
  const dots = []
  recent.forEach((w,i) => {
    if (!Number.isFinite(w.views) || w.views < 0) { connected = false; return }
    const x = recent.length > 1 ? i * 300 / (recent.length - 1) : 150
    const y = 60 - w.views / ceiling * 52
    path += `${connected ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`
    dots.push([x,y]); connected = true
  })
  return path && <svg className="md-spark" viewBox="0 0 300 64" role="img" aria-label="最近作品播放走势">
    <path className="md-l" d={path}/>{dots.map(([x,y],i) => <circle key={i} className="md-dot" cx={x} cy={y} r="2.2" fill="currentColor"/>)}
  </svg>
}

function Review({ api, data, reload, say, dock }) {
  // Newest first: what was published last is what you are reviewing.
  const works = [...(data?.works || [])].sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''))
  const summary = reviewSummary(works)
  const { ask } = usePageChat(api, data, dock, say)
  return (
    <SidePage title="复盘" ask={ask}
      placeholder="贴数据，或问「这个月哪类内容最值得继续做」" suggestions={['为什么最好的那条表现好？', '把第一条规则写进风格']}
      hello={'把作品的播放、点赞、收藏贴给我，我一条条记进复盘，再告诉你哪些写法值得留下来。'}>
      <div className="md-scroll"><article className="folio-review">
        <header className="folio-page-head"><div><h1>复盘</h1>
          {works.length > 0 && <p>{works.length} 条作品，{summary.measured ? `已录入 ${compact(summary.views)} 次播放。` : '还没有录入播放数。'}</p>}</div>
          <div className="folio-page-actions">
            <button type="button" className="md-btn md-solid md-sm" onClick={() => ask('记录一条作品的复盘数据：').catch(e => say(e.message))}>录入数据</button>
            <button className="md-btn md-line md-sm" onClick={() => ask('和爆款雷达里的赛道样本比一比').catch((e) => say(e.message))}>和赛道样本比</button>
          </div>
        </header>
        {works.length > 0 && <dl className="folio-figures">
          <div><dt>已记录播放</dt><dd>{summary.measured} / {works.length}</dd></div>
          <div><dt>最多播放</dt><dd>{compact(works.reduce((max, w) => Number.isFinite(w.views) ? Math.max(max ?? 0, w.views) : max, null))}</dd></div>
        </dl>}
        {summary.measured > 0 && <div className="folio-trend"><ReviewTrend works={works} />
          {summary.leaders.length === 1 && <p>播放最多 · {summary.leaders[0].title}</p>}
          {summary.leaders.length > 1 && <p>{summary.leaders.length} 条作品并列播放最多。</p>}
        </div>}
        <section><h2>作品</h2>{works.length ? <div className="folio-ledger" tabIndex={0} role="region" aria-label="作品数据">
          <table><thead><tr>{['标题','形式','发布','播放','点赞','收藏','分享'].map(s => <th scope="col" key={s}>{s}</th>)}</tr></thead>
            <tbody>{works.map(w => {
              const draft = w.draftId && data?.drafts?.find(d => d.id === w.draftId)
              const form = w.form || draft?.kinds?.[w.platform]?.form || draft?.form
              return <tr key={w.id}><th scope="row">{w.title}</th><td>{FORMS[form] || (form === 'image' ? '图文' : '—')}</td>
                <td>{w.publishedAt ? w.publishedAt.slice(5,10) : '—'}</td>
                {[w.views, w.likes, w.collects, w.shares].map((v,i) => <td key={i}>{compact(v)}{i === 0 && summary.views > 0 && Number.isFinite(v) && <small className="folio-share">占 {Math.round(v / summary.views * 100)}%</small>}</td>)}</tr>
            })}</tbody>
          </table></div> : <p className="folio-empty">{data ? '还没有作品数据。' : '正在读取作品…'}</p>}</section>
        <section><h2>学到的</h2>{data?.rules?.length ? <div className="folio-rules">{data.rules.map(r => <article key={r.id}>
          <strong>{r.text}</strong>{r.basis && <p>{r.basis}</p>}
          <button type="button" aria-pressed={!!r.adopted} className={cx("md-btn md-sm",r.adopted ? "md-ghost" : "md-line")} onClick={async () => {
            try { await api({ op: 'rule-adopt', id: r.id, adopted: !r.adopted }); await reload(true); say(r.adopted ? '已从风格里移除' : '已写进风格') }
            catch (error) { say(error.message) }
          }}>{r.adopted ? '已写进风格' : '写进风格'}</button>
        </article>)}</div> : <p className="folio-empty">在对话里复盘已发布的作品，这里会收下有数据依据的写作规则。</p>}</section>
      </article></div>
    </SidePage>
  )
}

/** 选题箱、排期、复盘 share one standing conversation: the desk's assistant. */
/**
 * The desk assistant (选题箱、排期、复盘): its conversation is a DSH session in the main column.
 * What the user types goes there whole — links included, with every query parameter.
 */
function usePageChat(api, data, dock, say) {
  const pane = React.useContext(PaneContext)
  const ask = useCallback(async (text) => {
    if (pane) { try { await pane.suggest(text) } catch (e) { say?.(e.message) } return }
    try {
      const a = data?.assistantId || (await api({ op: 'assistant' })).id
      // The assistant has no page of its own: its conversation opens without a tab.
      await globalThis.__dshMediaDeskOpen(a, { message: text, page: false })
    } catch (e) { say?.(e.message) }
  }, [api, data?.assistantId, dock, say, pane])
  return { ask }
}

/**
 * 选题箱、排期、复盘 share the 成稿 layout: the conversation on the left, the page on the right.
 * On the inbox the composer also takes ideas: 「记下」 files what was typed as an idea without
 * asking the assistant; Enter talks to the assistant. The column folds away and remembers it.
 */
const SIDE_KEY = 'dsh-creator-desk:side'
function readSide() { try { return localStorage.getItem(SIDE_KEY) !== 'closed' } catch { return true } }
function writeSide(open) { try { localStorage.setItem(SIDE_KEY, open ? 'open' : 'closed') } catch {} }

/**
 * 选题箱、排期、复盘 on the home page: the page fills the panel; a slim bar at the top takes a
 * note (「记下」 files it in 选题箱) or a question for the desk assistant, whose conversation
 * opens in DSH's main column (插件规划/39d).
 */
function SidePage({ title, placeholder, suggestions, onNote, children, ask }) {
  const pane = React.useContext(PaneContext)
  if (pane) return (
    <section className="md-product md-sidepage md-pane-page" data-desk-page={title}>
      {onNote ? <NoteLine onNote={onNote} /> : null}
      {children}
    </section>
  )
  return (
    <div className="md-home">
      <AskDock title={title} placeholder={placeholder} suggestions={suggestions} onNote={onNote} ask={ask} />
      <section className="md-product md-sidepage">{children}</section>
    </div>
  )
}

/**
 * The 0.3 composer, at the top of 选题箱 / 排期 / 复盘: a rounded card that grows with the text,
 * suggestion chips above it. Enter asks the desk assistant (its conversation opens in the main
 * column, the button shows it is opening); 「记下」 files the line in 选题箱 without asking anything.
 */
function AskDock({ title, placeholder, suggestions = [], onNote, ask }) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState('')
  const ref = useRef(null)
  useLayoutEffect(() => { const el = ref.current; if (!el) return; el.style.height = '0px'; el.style.height = Math.min(132, Math.max(24, el.scrollHeight)) + 'px' }, [draft])
  const empty = !draft.trim()
  const go = async (text) => {
    const t = String(text ?? draft).trim()
    if (!t || sending) return
    setSending('ask')
    try { await ask(t); if (text === undefined) setDraft('') } finally { setSending('') }
  }
  const note = async () => {
    const t = draft.trim()
    if (!t || sending) return
    setSending('note')
    try { if (await onNote(t)) setDraft('') } finally { setSending('') }
  }
  return (
    <div className="md-askdock">
      {suggestions.length ? (
        <div className="md-suggest">
          {suggestions.map((t) => <button key={t} title={t} disabled={Boolean(sending)} onClick={() => go(t)}>{t.split('\n')[0]}</button>)}
        </div>
      ) : null}
      <div className={cx('md-composer', sending && 'md-sending')}>
        <textarea ref={ref} rows={1} value={draft} placeholder={placeholder} aria-label={`${title}：对工作台说`} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) { e.preventDefault(); go() } }} />
        <div className="md-bar">
          <span className="md-hint">{sending === 'ask' ? '正在打开对话…' : onNote ? 'Enter 问工作台 · 「记下」直接放进选题箱' : 'Enter 问工作台 · Shift+Enter 换行'}</span>
          <span className="md-grow" />
          {onNote ? <button className="md-btn md-line md-sm md-note-btn" disabled={empty || Boolean(sending)} onClick={note}>{sending === 'note' ? <span className="md-spin" /> : null}记下</button> : null}
          <button className="md-send" aria-label="问工作台" title="问工作台" disabled={empty || Boolean(sending)} onClick={() => go()}>{sending === 'ask' ? <span className="md-spin" /> : <IconUp size={15} />}</button>
        </div>
      </div>
    </div>
  )
}

/** 选题箱顶部：写一句灵感，回车记下（直接存进选题箱，不经过模型）。 */
function NoteLine({ onNote }) {
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const save = async () => {
    const t = text.trim()
    if (!t || saving) return
    setSaving(true)
    try { if (await onNote(t)) setText('') } finally { setSaving(false) }
  }
  return <div className="md-noteline">
    <input value={text} disabled={saving} aria-label="写一句灵感，回车记下" placeholder="写一句灵感或贴一个链接，回车记下" onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) { e.preventDefault(); void save() } }} />
    <button type="button" className="md-btn md-line md-sm" disabled={!text.trim() || saving} onClick={save}>记下</button>
  </div>
}

/* ───────────── wiring ───────────── */

export function createApi(scope) {
  return async (input) => {
    const r = await scope.remote[SERVICE].request(input)
    const e = !r?.ok ? r?.value?.error || r?.error : r?.value?.error
    if (!r?.ok || e) throw Object.assign(new Error(e?.message || '连接中断，请稍后再试。'), {code: e?.code})
    return r.value
  }
}

async function install(ctx) {
  const bundled = typeof __DSH_DESK_STYLE__ === 'string'
  const style = document.createElement(bundled ? 'link' : 'style')
  if (bundled) {
    style.rel = 'stylesheet'
    style.href = new URL(__DSH_DESK_STYLE__, document.baseURI).href
  } else style.textContent = css + theme + askTheme + resultCss + prototypeTheme + prototypeResults + stageCss + boardCss + tabletopCss + folioCss + studioResultsCss + boarduiCss
  document.head.append(style)
  ctx.effect(() => () => style.remove())
  const unmount = await ctx.remote.$mount({ package: PACKAGE, descriptors })
  const mounted = ctx.inject(['remote.' + SERVICE], (scope) => {
    const api = createApi(scope)
    const dock = createDock(ctx)
    const openChatView = (sid) => openTableChat('media-desk', dock.mounted(), sid, () => dock.open(sid))
    links.dock = dock
    // 技能清单：客户端挂载时取一次，宿主只读；取不到就是空列表，菜单不出现。
    const skillItems = createSkillItemsLoader(api)
    // 所有「往输入框写一句」的入口都走这里：只写给当前挂着的会话，
    // 等原生输入框就绪再写，写完聚焦、光标在末尾；切换会话后旧写入直接跳过。
    const fillInput = async (sessionId, text, append = false, replaceExact) => {
      const isCurrent = () => dock.mounted() === sessionId
      if (!isCurrent()) return 'skipped'
      const ready = await waitForComposer(ctx, sessionId, { isCurrent })
      if (!ready) return 'skipped'
      try {
        return putInComposer(ctx, sessionId, text, { append, replaceExact, isCurrent })
      } catch (error) {
        try { ready.input?.notify?.('error', error?.message || '会话输入框还没准备好，请再试一次。') } catch {}
        return 'unavailable'
      }
    }
    const filmPreviews = new Map()
    const receiptNames = new Map()
    let conversations = []
    let opening = 0

    /**
     * Open an object and keep its workbench pages inside the conversation surface.
     * The explicit 写这篇 action initializes the draft of a silent session.
     */
    const open = async (id, extra = {}) => {
      const ticket = ++opening
      keepInput()
      const r = await api({ op: 'session-open', id, ...(extra.message ? { message: extra.message } : {}) })
      if (ticket !== opening || (extra.stillHere && !extra.stillHere())) return
      adopt(r)
      const chatRequested = !extra.previewPlatform && (extra.showChat || extra.prefill || extra.draft || extra.message)
      await (chatRequested ? openChatView(r.sessionId) : dock.open(r.sessionId))
      if (ticket !== opening) return
      rememberChat(r.sessionId)
      if (extra.previewPlatform) {
        filmPreviews.set(r.sessionId, { id, platform: extra.previewPlatform })
        showPage('write')
        notifyOwned()
      }
      // 回到这篇的会话：先把它上次没发的文字/附件放回输入框，再按原来的路径回填提示词。
      recoverInput(id, r.sessionId)
      // 画布递进来的话只往后接：用户已经在输入框里写的东西不能被顶掉（回填覆盖）。
      if (extra.draft) await fillInput(r.sessionId, extra.draft, true)
      else if (r.kickoff && r.owner?.kind === 'draft' && extra.prefill) {
        const { text } = await api({ op: 'kickoff', id, sessionId: r.sessionId })
        if (ticket === opening) await fillInput(r.sessionId, text)
      }
      refreshInBackground(true)
    }
    const write = async (idea) => { const d = await api({ op: 'draft-open', ideaId: idea.id }); primeObject(d); await open(d.id, { prefill: true }) }

    // The radar (and old cards) hand work over here; it opens straight in the main column.
    const receive = async (card) => { const idea = await api({ op: 'topic-receive', card }); await write(idea); return idea }
    const show = async (radarId) => {
      const found = await api({ op: 'topic-find', radarId })
      if (!found?.found) return false
      if (found.draftId) await open(found.draftId)
      else { keepInput(); try { ctx.layout?.selectPanel?.('media-desk') } catch {} }
      return true
    }
    const breakdown = async (sample) => {
      const st = await api({ op: 'study-open', sample })
      primeObject(st)
      await open(st.id)
      return true
    }
    const topics = async ({ samples = [], note = '' } = {}) => {
      const r = await api({ op: 'study-topics', samples, note })
      const lines = samples.slice(0, 10).map((x, i) => `${i + 1}. ${x.title || '（无标题）'}${x.metrics?.likes != null ? ` · 赞 ${x.metrics.likes}` : ''}${x.metrics?.collects != null ? ` · 藏 ${x.metrics.collects}` : ''}${x.tags?.length ? ` · ${x.tags.join('、')}` : ''}${x.url ? `\n   ${x.url}` : ''}`)
      // Into the input box, not sent: the user may add to it first.
      await open(r.id, { draft: `根据这 ${r.count} 条样本推荐选题${note ? `（${note}）` : ''}：\n${lines.join('\n')}` })
      return true
    }
    // Which sessions are the desk's: refreshed from the overview, read synchronously by the header.
    const owned = new Map()
    // `/` 菜单交给宿主的 inputTriggers：工作台的对话里列本插件技能，排在原生命令前面。
    // 宿主没有这个服务时（旧版本）才用下面自己画的那层菜单。
    let nativeSlash = false
    try {
      ctx.inject(['inputTriggers'], (trig) => {
        trig.effect(() => trig.inputTriggers.registerSource(createDeskSkillSource({
          load: () => skillItems.load(),
          inDesk: (session) => Boolean(session?.sessionId && owned.has(session.sessionId)),
        })))
      })
      nativeSlash = true
    } catch (error) {
      nativeSlash = false
      try { console.warn('DSH_CREATOR_DESK_SLASH', error?.message || error) } catch {}
    }
    const ownedListeners = new Set()
    const subscribeOwned = (fn) => { ownedListeners.add(fn); return () => ownedListeners.delete(fn) }
    let ownedVersion = 0
    ownedListeners.add(() => { ownedVersion += 1 })
    const useOwnedVersion = () => React.useSyncExternalStore(subscribeOwned, () => ownedVersion)
    const mainSessionId = dock.mounted
    let deskWorkspace = ''
    let ownedLoaded = false
    const storage = defaultStorage()
    const lastChatKey = 'dsh-creator-desk:last-chat'
    const rememberChat = (sid) => { try { storage.setItem(lastChatKey, sid) } catch {} }
    const lastChat = () => { try { return storage.getItem(lastChatKey) || '' } catch { return '' } }
    scope.effect(() => dock.subscribe(() => {
      const sid = mainSessionId()
      if (owned.has(sid) && !owned.get(sid).archived) rememberChat(sid)
    }))
    const notifyOwned = () => { for (const fn of ownedListeners) fn() }
    // 未发送输入：按「稿件/对象 + 会话」留一份草稿。切页、切以前的对话和刷新回来后，
    // 文字放回原生输入框；附件只留元信息/本页生命周期里还拿得到的 File。
    const drafts = createComposerDrafts(ctx, {
      storage,
      currentSession: () => dock.mounted(),
      objectOf: (sid) => owned.get(sid)?.id || '',
      // pagehide 也会在普通对话里触发：只存工作台自己的会话。
      ownsSession: (sid) => owned.has(sid),
    })
    const keepInput = () => { try { drafts.flush() } catch {} }
    const recoverInput = (objectId, sessionId) => {
      try { drafts.restore(objectId || '', sessionId) } catch {}
      try { drafts.watch(objectId || '', sessionId) } catch {}
    }
    // 刷新/关闭页面时补存一次；平时每次输入变化都由 watch 写进草稿。
    const flushInput = () => { try { drafts.flush() } catch {} }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', flushInput)
      scope.effect(() => () => window.removeEventListener('pagehide', flushInput))
    }
    scope.effect(() => () => drafts.dispose())
    // session-open names the conversation's object: the header shows it without waiting for a re-read.
    const adopt = (r) => {
      if (!r?.sessionId || !r.owner) return
      deskPage = r.owner.kind === 'study' ? 'study' : r.owner.batchRun ? 'inbox' : DESK_START_PAGE
      owned.set(r.sessionId, { ...owned.get(r.sessionId), ...r.owner })
      if (conversations.some(row => row.sessionId === r.sessionId)) {
        conversations = conversations.map(row => row.sessionId === r.sessionId ? { ...row, id: r.owner.id } : row)
      } else {
        conversations = [...conversations, { id: r.owner.id, sessionId: r.sessionId, title: '空白对话', blank: true }]
      }
      notifyOwned()
    }
    let indexRead, index, disposed = false
    const activeDesk = () => owned.has(mainSessionId()) && ctx.layout.panelInfo.getSnapshot().activePanelId == null
    const withForms = rows => {
      const objects = new Map(index.objects.map(row => [row.id, row]))
      return rows.map(row => {
        const object = objects.get(row.id)
        return {...row, form:object?.form, artifactTitle:object?.title, kind:index.sessions[row.sessionId]?.kind}
      })
    }
    const nativeSessions = ctx.get('sessions').list
    const nativeRows = () => nativeSessions.getSnapshot().byId
    const mergeProgress = (sid, summary) => {
      if (!index?.sessions[sid]) return
      const old = conversations.find(row => row.sessionId === sid)
      const row = {sessionId:sid, id:index.sessions[sid].id,
        title:summary.title || (summary.activityAt ? index.sessions[sid].title : '空白对话'),
        activityAt:summary.activityAt, blank:!summary.turns && !summary.activityAt}
      if (old && !old.provisional && old.title === row.title && old.activityAt >= row.activityAt && old.blank === row.blank) return
      conversations = withForms(indexedRows(index, nativeRows(), [...conversations, row]))
      notifyOwned()
    }
    const directoryHistory = directoryActivity({
      ids: () => conversations.filter(row => !row.virtual).map(row => row.sessionId),
      stamp: sid => nativeRows()[sid]?.updatedAt || index?.objects.find(row => row.id === index.sessions[sid]?.id)?.activityAt || 0,
      active: () => Boolean(index && !disposed && activeDesk() && document.visibilityState !== 'hidden'),
      load: async sessionId => (await api({op:'overview', history:'activity', sessionId})).progress,
      accept: mergeProgress,
    })
    const syncNative = () => {
      if (!index || disposed || !activeDesk()) return
      const next = withForms(indexedRows(index, nativeRows(), conversations))
      if (next.length === conversations.length && next.every((row,i) => {
        const current = conversations[i]
        return row.sessionId === current.sessionId && row.title === current.title && row.activityAt === current.activityAt &&
          row.blank === current.blank && row.noNativeSummary === current.noNativeSummary
      })) return
      conversations = next
      notifyOwned()
    }
    scope.effect(() => nativeSessions.subscribe(syncNative))
    const refreshOwned = (afterMutation = false) => {
      if (disposed) return Promise.resolve()
      if (indexRead) return afterMutation === true ? indexRead.then(() => refreshOwned()) : indexRead
      indexRead = api({op:'overview', history:'index'}).then(next => {
        if (disposed) return
        index = next
        owned.clear()
        for (const [sid, owner] of Object.entries(index.sessions)) owned.set(sid, owner)
        conversations = withForms(indexedRows(index, ctx.get('sessions').list.getSnapshot().byId, conversations))
        deskWorkspace = index.workspaceId || deskWorkspace
        ownedLoaded = true
        notifyOwned()
      }).finally(() => { indexRead = undefined })
      return indexRead
    }
    const refreshInBackground = (afterMutation = false) => { void refreshOwned(afterMutation).catch(() => {}) }
    refreshInBackground()
    const tickOwned = () => {
      if (document.visibilityState === 'visible' && activeDesk()) { refreshInBackground(); directoryHistory.refresh() }
    }
    const ownedTimer = setInterval(tickOwned, 15000)
    document.addEventListener('visibilitychange', tickOwned)
    scope.effect(() => () => {
      disposed = true
      clearInterval(ownedTimer); directoryHistory.show(false)
      document.removeEventListener('visibilitychange', tickOwned)
    })
    // 对话有新进展时刷新历史，工具写入时同时刷新成稿。
    const watchProgress = (sessionId) => {
      const sessions = ctx.get?.('sessions')
      if (!sessions?.binding || !sessionId || !owned.has(sessionId)) return undefined
      let source, off
      const wire = () => {
        const next = sessions.binding(sessionId)?.eventSource
        if (next === source) return
        off?.()
        source = next
        if (!next) return
        let revision, progress, previousCount = 0
        const update = () => {
          const { revision: current, entries, change } = next.getSnapshot()
          if (current === revision) return
          const delta = current === revision + 1 && Array.isArray(change?.entries) && entries.length === previousCount + change.entries.length
          const events = delta ? change.entries : entries
          const wasMounted = revision != null
          revision = current
          previousCount = entries.length
          progress = advanceProgress(delta ? progress : undefined, events)
          if (progress.activityAt || progress.turns) mergeProgress(sessionId, progress)
          if (wasMounted && events.some(({event}) => event?.type === 'tool/result')) {
            window.dispatchEvent(new CustomEvent('dsh:media-desk:changed'))
          }
        }
        off = next.subscribe(update)
        update()
      }
      const offList = sessions.list?.subscribe?.(wire)
      wire()
      return () => { offList?.(); off?.() }
    }
    const ownedApi = { refresh: refreshOwned, owned, ctx }
    const openConversation = async (sessionId, stillHere = () => true, { showChat = false } = {}) => {
      const ticket = ++opening
      if (!owned.has(sessionId)) await refreshOwned()
      if (ticket !== opening || !stillHere()) return
      const owner = owned.get(sessionId)
      if (!owner) throw Object.assign(new Error('找不到这段自媒体对话。'), {code:'NOT_FOUND'})
      keepInput()
      const r = await api({ op: 'session-switch', id: owner.id, sessionId, keep: true })
      if (ticket !== opening || !stillHere()) return
      adopt(r)
      await (showChat ? openChatView(r.sessionId) : dock.open(r.sessionId))
      if (ticket !== opening) return
      rememberChat(r.sessionId)
      recoverInput(owner.id, r.sessionId)
    }
    const openNewChat = async (op = 'session-new', stillHere = () => true) => {
      const ticket = ++opening
      keepInput()
      const r = await api({ op })
      if (ticket !== opening || !stillHere()) return
      adopt(r)
      await dock.open(r.sessionId)
      if (ticket !== opening) return
      rememberChat(r.sessionId)
      recoverInput(r.owner.id, r.sessionId)
      if (op === 'week-open' && r.owner.kind === 'desk' && !r.owner.batchRun) showPage('home')
      refreshInBackground(true)
    }
    const withComposerDraft = row => {
      const draft = (row.blank || (row.provisional && row.noNativeSummary)) &&
        (readDraft(storage, row.id, row.sessionId) || readDraft(storage, '', row.sessionId))
      if (!draft) return row
      const title = draft.text.replace(/\s+/gu, ' ').trim().slice(0, 24) || '附件草稿'
      return { ...row, title, blank: false }
    }
    const historyWithDrafts = () => conversations.map(withComposerDraft)
    const goHome = async (stillHere = () => true) => {
      if (!ownedLoaded) await refreshOwned()
      if (!stillHere()) return
      const last = lastChat()
      const owner = owned.get(last)
      if (owner && !owner.archived) {
        try {
          await openConversation(last, stillHere)
          if (dock.mounted() === last && owner.kind === 'desk' && !owner.batchRun) {
            const row = conversations.find(row => row.sessionId === last)
            if (row && withComposerDraft(row).blank) showPage('home')
          }
          return
        } catch (error) {
          if (!['SESSION_GONE', 'ARCHIVED', 'NOT_FOUND'].includes(error.code)) throw error
        }
      }
      for (const row of historyWithDrafts()) {
        if (!stillHere()) return
        if (row.archived || row.blank || row.sessionId === last) continue
        try {
          if (row.virtual) await open(row.id, {stillHere})
          else await openConversation(row.sessionId, stillHere)
          return
        } catch (error) {
          if (!['SESSION_GONE', 'ARCHIVED', 'NOT_FOUND'].includes(error.code)) throw error
        }
      }
      if (stillHere()) await openNewChat('week-open', stillHere)
    }
    function WeekEntry() {
      const [error,setError] = useState('')
      const mounted = useRef(false)
      const enter = () => { setError(''); return goHome(() => mounted.current).catch(e => { if (mounted.current) setError(e.message) }) }
      useEffect(() => { mounted.current = true; enter(); return () => { mounted.current = false } }, [])
      return error ? <div role="alert">{error} <button onClick={enter}>重试</button></div> : <p role="status">正在打开自媒体工作台…</p>
    }
    scope.effect(() => registerRelatedStudio('media-desk', async source => {
      const row = owned.get(source.sessionId)
      if (row?.id === source.id && !row.archived) await openConversation(source.sessionId)
      else await open(source.id)
      return true
    }))
    let deskPage = DESK_START_PAGE
    const displayed = (sid) => owned.get(sid)
    const showPage = (id) => {
      deskPage = id
      notifyOwned()
    }
    // 先收掉挂载前写进来的旧页面请求，再把桥挂上：桥的 __dshMediaDeskPage setter 从此转发到 showPage。
    const initialPage = consumePageSignal()
    installBridge({
      scope,
      getDock: () => dock,
      getOwned: () => ownedApi,
      open, openConversation,
      getPage: () => deskPage,
      setPage: (value) => { showPage(value) },
      receive, show, breakdown, topics,
    })
    // 保留 install 内的雷达切页监听：事件和直接写 __dshMediaDeskPage 两条路都要通。
    const offPageSignal = bindPageSignal((id) => { showPage(id) })
    scope.effect(() => () => offPageSignal())
    if (initialPage) showPage(initialPage)
    const config = {
      id: 'media-desk', name: '自媒体工作台', accent: 'desk', headOnly: true,
      remakeProgress: input => api({ op: 'remake-progress', ...input }),
      pictureProgress: input => api({ op: 'picture-progress', ...input }),
      voiceProgress: input => api({ op: 'voice-progress', ...input }),
      showRemakeFilm: (draftId, platform, sessionId) => {
        if (dock.mounted() !== sessionId || displayed(sessionId)?.id !== draftId) return
        showPage('write')
        window.dispatchEvent(new CustomEvent(SHOW_RECEIPT, { detail: { sessionId, show: { id: draftId, part: 'film' }, platform } }))
      },
      videoProject: (project, sessionId) => {
        const video = globalThis.__dshVideoWorkbench
        return video?.open ? () => video.open({ project, sessionId }) : null
      },
      target: (show,sid) => show?.kind === 'draft' && dock.mounted() === sid
        ? findCanvasTarget(document, show.id, show.part) : null,
      agentName: '写稿 Agent',
      placeholder: '说说想做什么',
      pages: deskPages,
      page: () => deskPage,
      openPage: (page) => {
        const sid = dock.mounted()
        filmPreviews.delete(sid)
        showPage(page)
      },
      newChat: openNewChat,
      loadingConversations: () => !ownedLoaded,
      onDirectoryChange: directoryHistory.show,
      conversations: historyWithDrafts,
      archiveChat: async ({ id, sessionId }) => {
        const ticket = opening
        const wasCurrent = dock.mounted() === sessionId
        if (wasCurrent) keepInput()
        await api({ op: 'session-archive', id, sessionId })
        await refreshOwned(true)
        const mounted = dock.mounted()
        if (wasCurrent && ticket === opening && (!mounted || mounted === sessionId)
            && ctx.layout.panelInfo.getSnapshot().activePanelId == null) await goHome()
      },
      restoreChat: async ({ id, sessionId }) => {
        await api({ op: 'session-restore', id, sessionId })
        await refreshOwned(true)
      },
      openChat: row => row.virtual ? open(row.id) : openConversation(row.sessionId),
    }
    function Receipt({ props, toolName }) {
      const saved = React.useSyncExternalStore(subscribeOwned, () => receiptNames.get(props.sessionId))
      const names = new Set(saved || [])
      if (toolName) names.add(toolName)
      if (props.block?.name) names.add(props.block.name)
      return <WorkbenchReceipt config={config} props={props} toolNames={names} />
    }
    installToolCards(scope, {
      api, ownerOf: (sid) => owned.get(sid) || null,
      useReceipt: (props) => {
        const inDesk = React.useSyncExternalStore(subscribeOwned, () => owned.has(props.sessionId))
        return inDesk ? <Receipt props={props} /> : null
      },
    })
    // Always inside the desk: its conversations stay out of 工作区 and 自媒体工作台 stays lit.
    scope.effect(() => installSidebarMask(ctx, {
      name: 'dsh-creator-desk', label: '自媒体工作台',
      workspaceId: () => deskWorkspace, isOwned: (sid) => owned.has(sid),
      // Named by sessionFor (host.js): an older build's conversation for a draft or a breakdown.
      isLeftover: (s) => /^(成稿|拆解) · |^自媒体工作台 · (助理|样本选题|本周|选题箱|排期|复盘)$/.test(String(s?.displayTitle || s?.title || '')),
      subscribe: subscribeOwned, refresh: refreshOwned, loaded: () => ownedLoaded,
    }), 'creator-desk: sidebar')

    function DeskFrame({ children, hero }) {
      const sid = React.useSyncExternalStore(dock.subscribe, mainSessionId)
      useOwnedVersion()
      const frame = useRef(null)
      const [session, setSession] = useState('')
      const [slashItems, setSlashItems] = useState([])

      useEffect(() => {
        let live = true
        skillItems.load().then((list) => { if (live) setSlashItems(list) })
        return () => { live = false }
      }, [])
      useLayoutEffect(() => {
        const occurrence = frame.current?.closest('[data-conversation-content]')
        setSession(occurrence?.closest('[data-phase]') ? occurrence.dataset.conversationSession || '' : '')
      }, [sid])
      const ownedSession = sid && session === sid && owned.has(sid) ? sid : ''
      const owner = ownedSession ? displayed(sid) : null
      const active = Boolean(owner)
      useEffect(() => ownedSession ? watchProgress(ownedSession) : undefined, [ownedSession])
      // 首页会话的 page 只在 adopt 换会话时用一次（那里会把它写进 deskPage）；
      // 之后一律以 deskPage 为准。否则从「排期」点回「成稿」，owner.page 还停在 cal，
      // 点哪一页都被它盖回去——顶栏、画布页签、选题箱里的按钮看着全都「点了没反应」。
      const page = config.page(owner)
      const showWelcome = Boolean(active && hero && owner?.kind !== 'study')
      const preview = filmPreviews.get(sid)
      // 正在看的这条会话：挂载/刷新回来时先补草稿（原生空的时候），之后跟着每次输入变化存一份。
      const draftingOwner = ownedSession ? owned.get(sid)?.id || '' : ''
      useEffect(() => {
        if (!draftingOwner) return undefined
        try { drafts.restore(draftingOwner, sid) } catch {}
        return drafts.watch(draftingOwner, sid)
      }, [sid, draftingOwner, drafts])
      const [heroHost,setHeroHost] = useState(null)
      useLayoutEffect(() => {
        if (!showWelcome) { setHeroHost(null); return }
        const node = frame.current
        const anchor = '[data-chain-overlay-fallback="conversation.composer"]'
        const syncHero = () => setHeroHost(node.querySelector(anchor)?.firstElementChild || null)
        const stopHero = watchPresence(node, anchor + ',' + anchor + ' > *', syncHero)
        const size = new ResizeObserver(() => {
          const paper = node.querySelector('.md-result')
          if (paper) node.style.setProperty('--md-paper-padding',getComputedStyle(paper).paddingInlineStart)
        })
        const stopPaper = watchPresence(node, '.md-result,.md-workbench-pane', () => {
          size.disconnect()
          for (const el of node.querySelectorAll('.md-result,.md-workbench-pane')) size.observe(el)
        })
        return () => { stopHero(); stopPaper(); size.disconnect(); node.style.removeProperty('--md-paper-padding') }
      }, [showWelcome, sid])
      useLayoutEffect(() => {
        if (!ownedSession) return
        const sessions=ctx.get('sessions')
        const notices=watchNotices(frame.current,sessions.binding(ownedSession)?.eventSource)
        const receipts=watchWorkbenchReceipts(scope,sessions,ownedSession,Receipt,LEGACY_CARD_TOOLS)
        const answers=watchWorkbenchAnswers(frame.current,sessions,ownedSession)
        const labels=watchWorkbenchAgentLabels(frame.current,config.agentName)
        return ()=>{notices?.();receipts?.();answers?.();labels?.()}
      }, [ownedSession])
      useEffect(() => {
        if (!ownedSession || receiptNames.has(ownedSession)) return
        let active = true
        api({ op:'receipt-tool-names', sessionId:ownedSession }).then(({ names }) => {
          if (!active) return
          receiptNames.set(ownedSession, names)
          notifyOwned()
        }).catch(() => {})
        return () => { active = false }
      }, [ownedSession])
      useEffect(() => {
        const show = e => {
          if (!ownedSession || e.detail !== ownedSession) return
          filmPreviews.delete(ownedSession)
          window.dispatchEvent(new CustomEvent('dsh:desk:result', {detail:{sessionId:ownedSession}}))
          notifyOwned()
        }
        window.addEventListener('dsh:media-desk:body', show)
        return () => window.removeEventListener('dsh:media-desk:body', show)
      }, [ownedSession])
      useEffect(() => {
        if (!ownedSession) return
        const showReceipt = ({ detail }) => {
          const show = detail?.show
          if (detail?.sessionId !== ownedSession) return
          if (show?.part === 'film' && detail.platform && displayed(ownedSession)?.id === show.id) {
            filmPreviews.set(ownedSession, {id:show.id, platform:detail.platform}); notifyOwned()
          } else if (config.target(show, ownedSession)) {
            filmPreviews.delete(ownedSession); notifyOwned()
          } else return
          requestAnimationFrame(() => scrollCanvasPart(config.target({ ...show, kind:'draft' }, ownedSession), show.part))
        }
        window.addEventListener(SHOW_RECEIPT, showReceipt)
        return () => window.removeEventListener(SHOW_RECEIPT, showReceipt)
      }, [ownedSession])
      const suggest = async (message) => {
        // 画布上的一句话要先有地方落：这一段会话把对话摊开，再写进原生输入框。
        window.dispatchEvent(new CustomEvent('dsh:desk:note', { detail: { sessionId: sid } }))
        await new Promise(requestAnimationFrame)
        await fillInput(sid, message, true)
      }
      const rebind = useCallback((next) => {
        if (dock.mounted() === sid) adopt({ sessionId: sid, owner: next })
      }, [sid])
      const mode = owner ? paneMode(owner, page) : 'stage'
      const tabs = active ? [
        ...(owner.kind === 'study' ? [{ id: 'study', label: '拆解' }] : []),
        ...config.pages(),
      ] : []
      return <DeskTable config={active && owner.kind === 'study' ? {...config, pages: () => tabs} : config} object={owner} sessionId={sid}
        commands={slashItems} onCommand={item => suggest(pickText(skillCandidate(item)))}
        switchDesk={id => ctx.layout.selectPanel(id)} frameRef={frame}
        defaultChatHidden={Boolean(active && page !== 'write' && page !== 'study')}
        frameProps={{ className: 'md-conversation-frame', 'data-desk-frame': active ? '' : undefined, 'data-wb-shell': active ? '' : undefined,
          'data-wb-accent': active ? config.accent : undefined, 'data-desk-hero': showWelcome ? '' : undefined }}
        chat={<div className="md-native-chat">{children}
          {showWelcome && heroHost && createPortal(<DraftWelcome inProject={owner?.kind === 'draft'} />,heroHost)}</div>}
        extras={owner && <><WorkbenchComposer frame={frame} config={config} />
          <WorkbenchSlash frame={frame} ctx={ctx} sessionId={sid} items={slashItems} commandItems={slashItems} menu={!nativeSlash} /></>}
        result={active && <div className="md-workbench-pane wb-result-pane"><div className="md-workbench-content">
          <Boundary key={`${sid}:${page}`}>{mode === 'study'
          ? <WorkbenchPages key={owner.id} api={api} owner={owner} dock={dock} />
          : <DeskStage api={api} owner={owner} sessionId={sid}
            onRebind={rebind}
            previewPlatform={preview?.id === owner.id ? preview.platform : undefined}
            page={page}
            open={(id, extra) => open(id, extra)} suggest={suggest} dock={dock}
            review={<section className="dsh-creator-desk md-tabpage md-pagepane" data-wb-accent="desk" aria-label="复盘">
              <div className="md-tabscroll md-pagescroll"><DeskPages api={api} dock={dock} open={(id, extra) => open(id, extra)} suggest={suggest} /></div>
            </section>} />}</Boundary></div></div>} />
    }
    const frameSlot = 'conversation.hero.frame'
    scope.slots.inject(frameSlot, () => scope.slots.register({ name: frameSlot, id: 'dsh-creator-desk:workbench' }, DeskFrame))

    scope.slots.inject('sidebar.panellist', () => scope.slots.register({ name: 'sidebar.panellist', id: 'media-desk', label: '自媒体工作台', order: 47 }, DeskMark))
    scope.slots.inject('main', () => scope.slots.register({ name: 'main', key: 'media-desk' }, WeekEntry))
  })
  let disposeStudios
  async function dispose() {
    try { await disposeStudios?.() }
    finally {
      try { await mounted.dispose?.() }
      finally { await unmount?.() }
    }
  }
  try {
    await mounted
    disposeStudios = await applyStudioClients(ctx)
  } catch (error) {
    await dispose()
    throw error
  }
  return dispose
}
// sidebarRight / sidebarRightTabs / uiWorkspace / workspaces: the main column, the right-hand tabs and 工作区 (插件规划/39d).
install.inject = ['slots', 'remote', 'layout', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace', 'sessions', 'workspaces']
// conversation: optional — prefills the input box of a new conversation (DSH's draft API).
export const inject = install.inject
export const apply = install
export default install
