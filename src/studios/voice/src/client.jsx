import { registerRelatedStudio, registerStudioOpener, relatedConversation } from '../../related-navigation.js'
import { observeFrameSession, watchStudioResult } from '../../result-watch.js'
import { resultTarget, revealResult } from '../../ResultTabs.jsx'
import { DeskTable } from '../../../tabletop/DeskTable.jsx'
import { BIcon } from '../../../boardui/boardui-icons.jsx'
import { useBoardShellTakeover, useBoardTheme } from '../../../boardui/boardui-theme.js'
/** 声音工作台的原生对话和当前成果。 */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { WorkbenchComposer } from './shell/composer.jsx'
import { watchNotices } from './shell/notifications.js'
import { WorkbenchReceipt, watchWorkbenchReceipts, watchWorkbenchAnswers, watchWorkbenchAgentLabels, SHOW_RECEIPT } from './shell/receipt.jsx'
import { WORKBENCH_VIEW, showWorkbenchView } from './shell/narrow-pane.jsx'
import { createDock } from './dock.js'
import { studioSessionOwnership } from '../../session-ownership.js'
import { installSidebarMask } from '../../../sidebar-mask.js'
import { changesNodes } from '../../../shell/dom-changes.js'
import { putInComposer } from './native-input.js'
import { VoiceStage } from './stage/VoiceStage.jsx'
import stageCss from './stage/styles/generated.css'
import theme from './shell/theme.css'
import ask from './shell/ask.css'
import prototypeTheme from './shell/prototype.css'
import css from './voice.css'

const panel = 'voice-workbench'
const lastConversationKey = 'dsh-voice-workbench:last-conversation'
const commands = [
  { name: 'voice-narrate', title: '制作旁白', hint: '配音 · 朗读', prompt: '请为下面这段文案制作旁白：' },
  { name: 'voice-separate', title: '分离人声与伴奏', hint: '音轨 · 原声', prompt: '请将我上传的素材分离为人声和伴奏。' },
  { name: 'voice-clone', title: '使用我的音色', hint: '声音样本 · 配音', prompt: '请使用我提供的声音样本，为下面这段话配音：' },
]

const VOICE_ACTIONS = [
  {
    id: 'narrate',
    icon: 'waveform',
    title: '稿件配旁白',
    desc: '逐句生成自然旁白，支持单句重读',
    prompt: '请为下面这段文案制作旁白：',
  },
  {
    id: 'separate',
    icon: 'headphones',
    title: '人声伴奏分离',
    desc: '提取干净人声与去人声伴奏轨',
    prompt: '请将我上传的素材分离为人声和伴奏。',
  },
  {
    id: 'clone',
    icon: 'mic',
    title: '克隆我的音色',
    desc: '用授权样本建立专属私有音色',
    prompt: '请使用我提供的声音样本，为下面这段话配音：',
  },
]

function VoiceWelcome({ inObject, suggest }) {
  const pills = inObject
    ? ['重读改过的段', '换成我的声音', '整段再配一版']
    : ['给《下班后 30 秒复习法》配旁白', '用我的声音', '把原片人声去掉']
  return (
    <section className="vw-b-welcome vo-welcome" aria-label="声音工作台快速开始">
      <h2>{inObject ? '这段旁白想怎么改？' : '想给什么配声音？'}</h2>
      <p>{inObject ? '在对话里说明要重读、换音色或调整节奏的内容。' : '选一项快捷开始，或直接贴一段字、拖入音视频素材。'}</p>
      <div className="vw-b-welcome-grid vo-welcome-grid">
        {VOICE_ACTIONS.map(item => (
          <button
            key={item.id}
            type="button"
            className="vw-b-welcome-card"
            onClick={() => suggest(item.prompt)}
          >
            <span className="vo-welcome-ico">
              <BIcon name={item.icon} size={18} />
            </span>
            <span>
              <strong>{item.title}</strong>
              <small>{item.desc}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="vw-b-welcome-pills">
        {pills.map(text => (
          <button key={text} type="button" onClick={() => suggest(text)}>{text}</button>
        ))}
      </div>
    </section>
  )
}

async function post(input) {
  const r = await fetch(new URL('api/voice/native', document.baseURI).href, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
  const data = await r.json().catch(() => ({}))
  if (!data.ok) throw new Error(data.error || '声音工作台暂时无法连接')
  return data.value
}

export const inject = ['slots', 'layout', 'sessions', 'workspaces', 'sidebarRight', 'uiWorkspace']
export async function apply(ctx) {
  let styleNode = null
  const ensureVoiceStyle = () => {
    if (styleNode) return
    const bundled = typeof __DSH_VOICE_STYLE__ === 'string'
    styleNode = document.createElement(bundled ? 'link' : 'style')
    if (bundled) {
      styleNode.rel = 'stylesheet'
      styleNode.href = new URL(__DSH_VOICE_STYLE__, document.baseURI).href
    } else {
      styleNode.textContent = theme + ask + prototypeTheme + stageCss + css
    }
    document.head.append(styleNode)
  }
  if (typeof __DSH_VOICE_STYLE__ === 'string') ensureVoiceStyle()
  ctx.effect(() => () => { styleNode?.remove(); styleNode = null })
  const dock = createDock(ctx), subs = new Set()
  let index = { sessions: {}, conversations: [] }, revision = 0, loaded = false, refreshing, archive = null
  let lastConversation = ''
  try { lastConversation = localStorage.getItem(lastConversationKey) || '' } catch {}
  const separationReceipts = new Map()
  const cachedResults = new Map()
  const rememberResult = (sid, entry) => {
    cachedResults.delete(sid)
    cachedResults.set(sid, entry)
    if (cachedResults.size > 20) cachedResults.delete(cachedResults.keys().next().value)
  }
  const notify = () => { revision++; for (const fn of subs) fn() }
  const subscribe = fn => { subs.add(fn); return () => subs.delete(fn) }
  const refresh = () => refreshing ||= post({ op: 'index', conversationsOnly: true }).then(next => { loaded = true; if (JSON.stringify(next) !== JSON.stringify(index)) { index = next; notify() } }).finally(() => { refreshing = null })
  const ownership = studioSessionOwnership({ read: () => post({ op: 'ownership' }), notify, ownerName: panel,
    dock, panelInfo: ctx.layout.panelInfo, sessions: ctx.sessions.list, workspaces: ctx.workspaces.list })
  const sessionObject = sid => index.sessions[sid] || ownership.get(sid)
  const remember = sid => {
    if (!sid || !sessionObject(sid) || sessionObject(sid).archived) return
    lastConversation = sid
    try { localStorage.setItem(lastConversationKey, sid) } catch {}
  }
  const openNative = async (sid, current = () => true) => {
    if (!current()) return
    if (!sessionObject(sid)) await ownership.load()
    if (!current()) return
    archive = null
    await dock.open(sid)
    remember(sid)
  }
  const open = async (id, current = () => true) => {
    const result = await post({ op: 'open', id })
    if (!current()) return
    if (result.archive) { archive = result.object; notify(); ctx.layout.selectPanel(panel); return }
    await openNative(result.sessionId, current)
  }
  const visible = () => ctx.layout.panelInfo.getSnapshot().activePanelId == null ? sessionObject(dock.mounted()) : null
  const openChat = async (row, current) => {
    if (row.legacy || row.virtual) return open(row.id, current)
    await post({ op: 'switch', id: row.id, sessionId: row.sessionId })
    await openNative(row.sessionId, current)
  }
  const resume = async current => {
    await ownership.load()
    if (!current()) return
    const row = ownership.resumeRow(lastConversation)
    if (row) {
      try { await openNative(row.sessionId, current); return } catch {}
    }
    if (current()) await open('home', current)
  }
  const home = () => { archive = null; notify(); ctx.layout.selectPanel(panel) }
  const conversations = () => ownership.conversations(index.conversations.map(row => ({ ...row, source: row.source || index.sessions[row.sessionId]?.source })))
  const newChat = async () => {
    const mounted = conversations().find(row => row.sessionId === dock.mounted() && !row.archived)
    if (mounted?.blank && mounted.id === 'home' && !archive) return openNative(mounted.sessionId)
    const r = await post({ op: 'new', id: 'home' })
    await openNative(r.sessionId)
  }
  ctx.effect(() => registerRelatedStudio(panel, async (source, current) => {
    if (!ownership.loaded()) await ownership.load()
    const row = relatedConversation(ownership.rows(), source)
    if (!current()) return false
    if (row) {
      await openNative(row.sessionId, current)
      return row.sessionId
    }
    const records = await post({ op: 'index', conversationsOnly: true, draftId: source.id })
    const related = relatedConversation(records.conversations, source)
    if (!related || !current()) return false
    await openChat(related, current)
    return related.sessionId
  }))
  ctx.effect(() => registerStudioOpener(panel, async current => {
    if (archive) return false
    if (!ownership.loaded()) await ownership.load()
    if (!current()) return false
    const row = ownership.resumeRow(lastConversation)
    if (!row) return false
    try {
      await openNative(row.sessionId, current)
      return true
    } catch {
      return false
    }
  }))
  const canOpenSource = source => source?.kind === 'creator'
    ? Boolean(globalThis.__dshMediaDesk?.openConversation || globalThis.__dshMediaDeskOpen)
    : source?.kind === 'dsh' && Boolean(source.sessionId) && (ctx.workspaces.list?.getSnapshot()?.items || [])
      .some(workspace => workspace.workspaceId === source.id && workspace.sessionIds.includes(source.sessionId))
  const openSource = async source => {
    if (source.kind !== 'creator') return dock.open(source.sessionId)
    if (source.sessionId && source.sessionId !== dock.mounted() && globalThis.__dshMediaDesk?.openConversation) {
      try { return await globalThis.__dshMediaDesk.openConversation(source.sessionId, undefined, { showChat: true }) } catch {}
    }
    if (globalThis.__dshMediaDeskOpen) return globalThis.__dshMediaDeskOpen(source.id, { showChat: true })
    throw new Error('来源对话暂时无法打开。')
  }
  const config = {
    id: panel, name: '声音工作台', agentName: '配音 Agent', placeholder: '说给什么配音，或者贴一段字', accent: 'voice', home,
    nameOnly: true, conversations, newChat, openChat, loadingConversations: () => !loaded,
    onDirectoryChange: open => open ? refresh() : undefined,
    archiveChat: async row => {
      const current = dock.mounted() === row.sessionId && !archive
      await post({ op: 'archive', id: row.id, sessionId: row.sessionId })
      await refresh()
      if (!current) return
      const next = conversations().find(item => !item.archived && !item.blank && !item.virtual)
      if (next) await openChat(next)
      else await open('home')
    },
    restoreChat: async row => {
      await post({ op: 'restore', id: row.id, sessionId: row.sessionId })
      await refresh()
    },
    voiceProgress: (jobId, sessionId) => post({ op: 'job-progress', jobId, sessionId }),
    target: (show, sid) => {
      if (dock.mounted() !== sid) return null
      return resultTarget(document.querySelector('.vo-pane'), show.part)
    },
  }
  ctx.effect(() => installSidebarMask(ctx, {
    name: panel, label: '自媒体工作台',
    workspaceId: () => [index.workspaceId, ...ownership.workspaceIds()],
    isOwned: ownership.owns, subscribe, refresh: ownership.load, loaded: () => ownership.loaded() || loaded,
  }))
  ctx.effect(() => {
    const stopOwnership = ownership.watch()
    const stop = dock.subscribe(() => { if (visible()) remember(dock.mounted()) })
    const off = ctx.layout.panelInfo.subscribe(() => {
      if (archive && ctx.layout.panelInfo.getSnapshot().activePanelId !== panel) { archive = null; notify() }
    })
    return () => { stopOwnership(); stop(); off() }
  })
  const suggest = async text => {
    const sid = dock.mounted()
    window.dispatchEvent(new CustomEvent('dsh:desk:note', { detail: { sessionId: sid } }))
    showWorkbenchView(sid, 'chat')
    await new Promise(requestAnimationFrame)
    return putInComposer(ctx, sid, text, { append: true, isCurrent: () => dock.mounted() === sid && Boolean(visible()) })
  }
  function Receipt({ props, toolName }) {
    const receipts = useSyncExternalStore(subscribe, () => separationReceipts.get(props.sessionId))
    const resolve = toolName === 'voice_separate'
      ? (result, args) => args.op === 'start' && result?.status === 'running' ? receipts?.[result.id] : undefined
      : undefined
    return <WorkbenchReceipt config={config} props={props} toolNames={new Set([toolName])} resolveOutcome={resolve} />
  }

  function Pane({ result, update, tab, onTabChange, onCloseLibrary }) {
    return (
      <VoiceStage
        api={post}
        data={result}
        refresh={update}
        canOpenSource={canOpenSource}
        openSource={openSource}
        suggest={suggest}
        tab={tab}
        onTabChange={onTabChange}
        onCloseLibrary={onCloseLibrary}
      />
    )
  }

  function Frame({ children, hero }) {
    const frame = useRef(null), sid = useSyncExternalStore(dock.subscribe, dock.mounted)
    useSyncExternalStore(subscribe, () => revision)
    const [session, setSession] = useState('')
    const [heroHost, setHero] = useState(null)
    const [outcome, setOutcome] = useState(null)
    const [voiceTab, setVoiceTab] = useState('narration')
    const lastTaskTabRef = useRef('narration')
    const tabTouchedRef = useRef(false)
    useLayoutEffect(() => observeFrameSession(frame.current, setSession), [sid, hero])
    const object = session === sid && sessionObject(sid)
    const active = object?.id
    useLayoutEffect(() => { if (active) ensureVoiceStyle() }, [active])
    const sameConversation = outcome?.owner === active && outcome?.sessionId === sid
    const cachedOutcome = !sameConversation && active ? cachedResults.get(sid) : null
    const shownOutcome = sameConversation ? outcome : (cachedOutcome?.owner === active ? cachedOutcome : null)
    const result = shownOutcome?.result
    const err = sameConversation ? outcome?.error : ''

    useEffect(() => {
      tabTouchedRef.current = false
      lastTaskTabRef.current = 'narration'
      setVoiceTab('narration')
    }, [sid, active])

    useEffect(() => {
      if (tabTouchedRef.current || !result) return
      if (!result.narrations?.length && result.separations?.length) {
        lastTaskTabRef.current = 'tracks'
        setVoiceTab('tracks')
      }
    }, [result])

    const handleVoiceTab = next => {
      tabTouchedRef.current = true
      if (next === 'narration' || next === 'tracks') lastTaskTabRef.current = next
      setVoiceTab(next)
    }

    const handleCloseLibrary = () => {
      tabTouchedRef.current = true
      setVoiceTab(lastTaskTabRef.current)
    }

    useLayoutEffect(() => {
      if (!active || !hero) { setHero(null); return }
      const sel = '[data-chain-overlay-fallback="conversation.composer"]'
      const sync = () => setHero(frame.current?.querySelector(sel)?.firstElementChild || null)
      sync()
      const ob = new MutationObserver(records => {
        if (changesNodes(records, sel) || records.some(r => r.target?.nodeType === 1 && r.target.matches?.(sel))) sync()
      })
      ob.observe(frame.current, { subtree: true, childList: true })
      return () => ob.disconnect()
    }, [active, hero])

    const reader = useRef(null)
    const update = async (fresh = false) => {
      const owner = reader.current
      if (!owner || owner.id !== active || owner.sid !== sid) return
      if (fresh && owner.pending) await owner.pending.catch(() => {})
      if (reader.current !== owner) return
      return owner.pending ||= post({ op: 'result', id: active, sessionId: sid }).then(result => {
        if (reader.current !== owner) return
        const signature = JSON.stringify(result)
        if (owner.signature !== signature) {
          owner.signature = signature
          owner.busy = result.separations?.some(row => ['queued', 'running'].includes(row.status)) ||
            result.narrations?.some(row => row.segments?.some(segment => segment.status === 'running'))
          const nextOutcome = { owner: active, sessionId: sid, result }
          rememberResult(sid, nextOutcome)
          setOutcome(nextOutcome)
        }
        if (JSON.stringify(result.separationReceipts) !== JSON.stringify(separationReceipts.get(sid))) {
          separationReceipts.set(sid, result.separationReceipts); notify()
        }
      }).catch(error => {
        owner.signature = undefined
        cachedResults.delete(sid)
        if (reader.current === owner) setOutcome(previous => ({ owner: active, sessionId: sid, error: error.message,
          result: previous?.owner === active && previous.sessionId === sid ? previous.result : undefined }))
        throw error
      }).finally(() => { owner.pending = null })
    }

    useEffect(() => {
      if (!active) return
      reader.current = { id: active, sid, pending: null }
      const stopReading = watchStudioResult({ sessions: ctx.sessions, sessionId: sid, read: update, isBusy: () => reader.current?.busy })
      const notice = watchNotices(frame.current, ctx.sessions.binding(sid)?.eventSource)
      const receipts = watchWorkbenchReceipts(ctx, ctx.sessions, sid, Receipt)
      const answers = watchWorkbenchAnswers(frame.current, ctx.sessions, sid)
      const labels = watchWorkbenchAgentLabels(frame.current, config.agentName)
      const reveal = e => {
        if (e.detail?.sessionId === sid) window.dispatchEvent(new CustomEvent(e.detail.view === 'chat' ? 'dsh:desk:note' : 'dsh:desk:result', { detail: { sessionId: sid } }))
      }
      const jump = e => {
        if (e.detail.sessionId !== sid) return
        reveal(e)
        const pane = frame.current?.querySelector('.vo-pane')
        const { part, id } = e.detail.show
        if (part === 'separation') {
          tabTouchedRef.current = true
          lastTaskTabRef.current = 'tracks'
          setVoiceTab('tracks')
        } else if (['versions', 'segs', 'voice'].includes(part)) {
          tabTouchedRef.current = true
          lastTaskTabRef.current = 'narration'
          setVoiceTab('narration')
        }
        revealResult(pane, part)
        if (part === 'separation') requestAnimationFrame(() => {
          const key = String(id || '').replace(/^separation:/u, '')
          pane?.querySelector('[data-separation="' + CSS.escape(key) + '"]')?.scrollIntoView({ block: 'nearest' })
        })
      }
      window.addEventListener(WORKBENCH_VIEW, reveal)
      window.addEventListener(SHOW_RECEIPT, jump)
      return () => { reader.current = null; stopReading(); notice?.(); receipts?.(); answers?.(); labels?.(); window.removeEventListener(SHOW_RECEIPT, jump); window.removeEventListener(WORKBENCH_VIEW, reveal) }
    }, [sid, active])

    const sidebarItems = active ? [{
      id: 'voices',
      label: '音色库',
      icon: 'mic',
      active: voiceTab === 'voices',
      onClick: () => {
        tabTouchedRef.current = true
        setVoiceTab(v => v === 'voices' ? lastTaskTabRef.current : 'voices')
        window.dispatchEvent(new CustomEvent('dsh:desk:result', { detail: { sessionId: sid } }))
      },
    }] : []

    const hasSource = Boolean(active && object?.source && canOpenSource(object.source))

    return (
      <DeskTable
        config={config}
        object={active ? object : null}
        sessionId={sid}
        commands={active ? commands : []}
        onCommand={item => suggest(item.prompt)}
        sidebarItems={sidebarItems}
        onSource={hasSource ? () => openSource(object.source) : undefined}
        sourceLabel={object?.source?.title || '回到原稿'}
        rpTitle="声音成果"
        switchDesk={id => ctx.layout.selectPanel(id)}
        frameRef={frame}
        frameProps={{ className: 'vo-frame', style: !active ? { display: 'contents' } : undefined, 'data-wb-shell': active ? '' : undefined, 'data-wb-accent': active ? 'voice' : undefined, 'data-vo-hero': active && hero ? '' : undefined }}
        chat={
          <div className="vw-chat vo-chat" style={!active ? { display: 'contents' } : undefined}>
            {children}
            {heroHost && active && createPortal(<VoiceWelcome inObject={active !== 'home'} suggest={suggest} />, heroHost)}
          </div>
        }
        extras={active && <WorkbenchComposer config={config} frame={frame} />}
        result={
          <aside className="wb-result-pane vo-pane" aria-label="声音成果">
            {err && (
              <div className="b-notice err vo-error" role="alert">
                <BIcon name="alert" size={16} className="sm" />
                <span>{err}</span>
                <button type="button" className="vo-notice-btn" onClick={() => update(true).catch(() => {})}>重试</button>
              </div>
            )}
            {result ? (
              <Pane
                key={sid}
                result={result}
                update={() => update(true)}
                tab={voiceTab}
                onTabChange={handleVoiceTab}
                onCloseLibrary={handleCloseLibrary}
              />
            ) : !err && (
              <div className="vo-results">
                <div className="vo-card vo-loading" role="status">
                  <span className="b-spinner" aria-hidden="true" />
                  <span>正在读取声音成果…</span>
                </div>
              </div>
            )}
          </aside>
        }
      />
    )
  }

  function Entry() {
    useSyncExternalStore(subscribe, () => revision)
    const [dark] = useBoardTheme()
    const [attempt, retry] = useState(0)
    const old = archive, [record, setRecord] = useState(null), [err, setErr] = useState('')
    useBoardShellTakeover(true, 'voice')
    useLayoutEffect(() => { ensureVoiceStyle() }, [])
    useEffect(() => {
      let live = true
      setErr('')
      async function show() {
        if (old) {
          const r = await post({ op: 'result', id: old.id })
          if (live) setRecord({ id: old.id, log: r.archive || [] })
          return
        }
        await resume(() => live && ctx.layout.panelInfo.getSnapshot().activePanelId === panel)
      }
      show().catch(e => { if (live) setErr(e.message) })
      return () => { live = false }
    }, [old, attempt])
    if (err) {
      return (
        <div className={`dsh-boardui vo-entry-shell${dark ? ' dark' : ''}`} data-boardui-active="voice">
          <div className="b-panel vo-entry-panel">
            <div role="alert" className="b-notice err vo-entry-notice">
              <BIcon name="alert" size={18} />
              <span>{err}</span>
            </div>
            <div className="vo-entry-actions">
              <button type="button" className="b-btn sm primary" onClick={() => retry(x => x + 1)}>重试</button>
              <button type="button" className="b-btn sm secondary" onClick={() => ctx.layout.selectPanel('media-desk')}>回自媒体工作台</button>
            </div>
          </div>
        </div>
      )
    }
    if (!old) {
      return (
        <div className={`dsh-boardui vo-entry-shell${dark ? ' dark' : ''}`} data-boardui-active="voice">
          <div className="b-panel vo-entry-panel">
            <div role="status" className="vo-loading">
              <span className="b-spinner" aria-hidden="true" />
              <span>正在打开声音工作台…</span>
            </div>
          </div>
        </div>
      )
    }
    const log = record?.id === old.id ? record.log : null
    return (
      <DeskTable
        config={config}
        object={old}
        sessionId={old.id}
        rpTitle="旧版归档"
        switchDesk={id => ctx.layout.selectPanel(id)}
        frameProps={{ className: 'vo-frame', 'data-wb-shell': '', 'data-wb-accent': 'voice' }}
        chat={
          <section className="vo-chat vo-archive scroll" aria-label="旧版对话记录">
            {log ? (
              log.length ? log.map((m, i) => (
                <article key={i} className={`vo-archive-msg${m.role === 'user' ? ' is-user' : ''}`} data-role={m.role}>
                  <strong>{m.role === 'user' ? '你' : '配音 Agent'}</strong>
                  <p>{m.text}</p>
                </article>
              )) : <p className="vo-muted">这条历史对话没有文字记录。</p>
            ) : (
              <div className="vo-loading" role="status">
                <span className="b-spinner" aria-hidden="true" />
                <span>正在读取对话…</span>
              </div>
            )}
          </section>
        }
        result={
          <aside className="wb-result-pane vo-pane" aria-label="声音成果">
            <div className="vo-results">
              <section className="vo-card vo-empty-card">
                <div className="vo-card-head">
                  <h3>旧版对话记录</h3>
                  <span className="b-status neutral">只读</span>
                </div>
                <p className="vo-muted">这是旧版声音工作台的只读归档记录。点击左侧「新配音」可开启新的配音或分轨任务。</p>
              </section>
            </div>
          </aside>
        }
      />
    )
  }

  ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({ name: 'conversation.hero.frame', id: 'voice-workbench:frame' }, Frame))
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel }, Entry))
}
apply.inject = inject
export default apply
