import { registerRelatedStudio, relatedConversation } from '../../related-navigation.js'
import { observeFrameSession, watchStudioResult } from '../../result-watch.js'
import { resultTarget, revealResult } from '../../ResultTabs.jsx'
import { DeskTable } from '../../../tabletop/DeskTable.jsx'
/** 声音工作台的原生对话和当前成果。 */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { WorkbenchComposer } from './shell/composer.jsx'
import { watchNotices } from './shell/notifications.js'
import { WorkbenchReceipt, watchWorkbenchReceipts, watchWorkbenchAnswers, watchWorkbenchAgentLabels, SHOW_RECEIPT } from './shell/receipt.jsx'
import { Welcome } from './shell/pieces.jsx'
import { WORKBENCH_VIEW, showWorkbenchView } from './shell/narrow-pane.jsx'
import { createDock } from './dock.js'
import { studioSessionOwnership } from '../../session-ownership.js'
import { installSidebarMask } from '../../../sidebar-mask.js'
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
  { name: 'voice-clone', title: '使用我的音色', hint: '声音样本 · 配音', prompt: '请使用我提供的声音样本，为下面这段话配音：' }
]

async function post(input) {
  const r = await fetch(new URL('api/voice/native', document.baseURI).href, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
  const data = await r.json().catch(() => ({}))
  if (!data.ok) throw new Error(data.error || '声音工作台暂时无法连接')
  return data.value
}

export const inject = ['slots', 'layout', 'sessions', 'workspaces', 'sidebarRight', 'uiWorkspace']
export async function apply(ctx) {
  const style = document.createElement('style')
  style.textContent = theme + ask + prototypeTheme + css + stageCss 
  document.head.append(style)
  ctx.effect(() => () => style.remove())
  const dock = createDock(ctx), subs = new Set()
  let index = { sessions: {}, conversations: [] }, revision = 0, loaded = false, refreshing, archive = null
  let lastConversation = ''
  try { lastConversation = localStorage.getItem(lastConversationKey) || '' } catch {}
  const separationReceipts = new Map()
  const notify = () => { revision++; for (const fn of subs) fn() }
  const subscribe = fn => { subs.add(fn); return () => subs.delete(fn) }
  const refresh = () => refreshing ||= post({ op: 'index', conversationsOnly: true }).then(next => { loaded = true; if (JSON.stringify(next) !== JSON.stringify(index)) { index = next; notify() } }).finally(() => { refreshing = null })
  const ownership = studioSessionOwnership({ read: () => post({ op: 'ownership' }), notify,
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
    await ownership.load()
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
    window.dispatchEvent(new CustomEvent('dsh:desk:note',{detail:{sessionId:sid}}))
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

  function Pane({ result, update }) {
    return <VoiceStage api={post} data={result} refresh={update} canOpenSource={canOpenSource} openSource={openSource} suggest={suggest} />
  }

  function Frame({ children, hero }) {
    const frame = useRef(null), sid = useSyncExternalStore(dock.subscribe, dock.mounted)
    useSyncExternalStore(subscribe, () => revision)
    const [session, setSession] = useState(''), [heroHost, setHero] = useState(null), [outcome, setOutcome] = useState(null)
    useLayoutEffect(() => observeFrameSession(frame.current, setSession), [sid, hero])
    const object = session === sid && sessionObject(sid)
    const active = object?.id
    const sameConversation = outcome?.owner === active && outcome?.sessionId === sid
    const result = sameConversation ? outcome?.result : undefined
    const err = sameConversation ? outcome?.error : ''
    useLayoutEffect(() => {
      if (!active || !hero) { setHero(null); return }
      const sync = () => setHero(frame.current?.querySelector('[data-chain-overlay-fallback="conversation.composer"]')?.firstElementChild || null)
      sync()
      const ob = new MutationObserver(sync)
      ob.observe(frame.current, { subtree: true, childList: true })
      return () => ob.disconnect()
    }, [active, hero])
    const reader = useRef(null)
    const update = async (fresh=false) => {
      const owner=reader.current
      if (!owner || owner.id!==active || owner.sid!==sid) return
      if (fresh && owner.pending) await owner.pending.catch(()=>{})
      if (reader.current!==owner) return
      return owner.pending ||= post({op:'result',id:active,sessionId:sid}).then(result=>{
        if (reader.current!==owner) return
        const signature = JSON.stringify(result)
        if (owner.signature !== signature) {
          owner.signature = signature
          owner.busy = result.separations?.some(row => ['queued', 'running'].includes(row.status)) ||
            result.narrations?.some(row => row.segments?.some(segment => segment.status === 'running'))
          setOutcome({owner:active,sessionId:sid,result})
        }
        if (JSON.stringify(result.separationReceipts)!==JSON.stringify(separationReceipts.get(sid))){
          separationReceipts.set(sid,result.separationReceipts); notify()
        }
      }).catch(error=>{
        owner.signature = undefined
        if (reader.current===owner) setOutcome(previous=>({owner:active,sessionId:sid,error:error.message,
          result:previous?.owner===active&&previous.sessionId===sid ? previous.result : undefined}))
        throw error
      }).finally(()=>{owner.pending=null})
    }
    useEffect(()=>{
      if(!active)return
      reader.current={id:active,sid,pending:null}
      const stopReading = watchStudioResult({ sessions: ctx.sessions, sessionId: sid, read: update, isBusy: () => reader.current?.busy })
      const notice = watchNotices(frame.current, ctx.sessions.binding(sid)?.eventSource)
      const receipts = watchWorkbenchReceipts(ctx, ctx.sessions, sid, Receipt)
      const answers = watchWorkbenchAnswers(frame.current, ctx.sessions, sid)
      const labels = watchWorkbenchAgentLabels(frame.current, config.agentName)
      const reveal = e => {
        if (e.detail?.sessionId===sid) window.dispatchEvent(new CustomEvent(e.detail.view==='chat'?'dsh:desk:note':'dsh:desk:result',{detail:{sessionId:sid}}))
      }
      const jump = e => {
        if (e.detail.sessionId !== sid) return
        reveal(e)
        const pane = frame.current?.querySelector('.vo-pane')
        const {part, id} = e.detail.show
        revealResult(pane, part)
        if (part === 'separation') requestAnimationFrame(() => {
          const key = String(id || '').replace(/^separation:/u, '')
          pane?.querySelector('[data-separation="' + CSS.escape(key) + '"]')?.scrollIntoView({block:'nearest'})
        })
      }
      window.addEventListener(WORKBENCH_VIEW, reveal)
      window.addEventListener(SHOW_RECEIPT, jump)
      return () => { reader.current=null; stopReading(); notice?.(); receipts?.(); answers?.(); labels?.(); window.removeEventListener(SHOW_RECEIPT, jump); window.removeEventListener(WORKBENCH_VIEW, reveal) }
    }, [sid, active])
    return <DeskTable config={config} object={active ? object : null} sessionId={sid}
      commands={active ? commands : []} onCommand={item => suggest(item.prompt)}
      switchDesk={id=>ctx.layout.selectPanel(id)} frameRef={frame}
      frameProps={{className:'vo-frame','data-wb-shell':active?'':undefined,'data-wb-accent':active?'voice':undefined,'data-vo-hero':active&&hero?'':undefined}}
      chat={<div className="vw-chat vo-chat">{children}
        {heroHost && active && createPortal(<Welcome accent="voice" className="vo-welcome" name="配音 Agent" title={active === 'home' ? '想给什么配声音？' : '这段旁白想怎么改？'}
          description={active === 'home' ? '说「给《…》配旁白」，或者直接贴一段字。' : '在对话里说明要修改或重做的内容。'}
          suggestions={active === 'home' ? ['给《下班后 30 秒复习法》配旁白', '用我的声音', '把原片人声去掉'] : ['重读改过的段', '换成我的声音', '整段再配一版']} suggest={suggest} />, heroHost)}
      </div>}
      extras={active && <WorkbenchComposer config={config} frame={frame} />}
      result={<aside className="wb-result-pane vo-pane" aria-label="声音成果">
        {err && <p role="alert">{err}</p>}
        {result ? <Pane key={sid} result={result} update={()=>update(true)} /> : !err && <p role="status">正在读取声音成果…</p>}
      </aside>} />
  }

  function Entry() {
    useSyncExternalStore(subscribe, () => revision)
    const [attempt,retry]=useState(0)
    const old = archive, [record, setRecord] = useState(null), [err, setErr] = useState('')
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
    }, [old,attempt])
    if (err) return <div role="alert" className="vo-entry">{err} <button onClick={()=>retry(x=>x+1)}>重试</button> <button onClick={()=>ctx.layout.selectPanel('media-desk')}>回自媒体工作台</button></div>
    if (!old) return <p role="status" className="vo-entry">正在打开声音工作台…</p>
    const log = record?.id === old.id ? record.log : null
    return <DeskTable config={config} object={old} sessionId={old.id} switchDesk={id=>ctx.layout.selectPanel(id)}
      frameProps={{className:'vo-frame','data-wb-shell':'','data-wb-accent':'voice'}}
      chat={<section className="vo-chat vo-archive" aria-label="旧版对话记录">
        {log ? log.map((m,i)=><article key={i} data-role={m.role}><b>{m.role==='user'?'你':'配音 Agent'}</b><p>{m.text}</p></article>) : <p role="status">正在读取对话…</p>}
      </section>}
      result={<p>旧版对话记录 · 只读</p>} />
  }

  ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({ name: 'conversation.hero.frame', id: 'voice-workbench:frame' }, Frame))
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel }, Entry))
}
apply.inject = inject
export default apply
