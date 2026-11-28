import { switchRelatedStudio } from '../studios/related-navigation.js'
import { bindRail } from './rail-interaction.js'
import { watchPreviewMedia } from './preview-media.js'
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

const studios = [
  { id: 'media-desk', accent: 'desk', name: '自媒体工作台' },
  { id: 'voice-workbench', accent: 'voice', name: '声音工作台' },
  { id: 'hypit-workbench', accent: 'video', name: '视频工作台' },
  { id: 'image-workbench', accent: 'image', name: '生图工作台' },
]
const names = { creator: '来自自媒体', dsh: '来自项目', own: '独立使用', unknown: '来源未记录' }
const kinds = { video: '视频', image: '图文', note: '图文', article: '长文', text: '长文', voice: '声音', draft: '稿件', study: '拆解' }
const accentTag = { desk: '对话', image: '生图', voice: '声音', video: '视频' }
const date = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' })
const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
function sourceKind(row) {
  const kind = row.source?.kind
  if (kind === 'creator' || kind === 'dsh') return kind
  return kind === 'standalone' || row.id === 'home' || row.blank ? 'own' : 'unknown'
}
function title(row) { return String(row?.title || row?.conversationTitle || '新对话').replace(/^当前\s*·\s*/u, '') }
function stamp(row) {
  const d = new Date(row.activityAt || row.updatedAt || NaN)
  if (!Number.isFinite(+d)) return ''
  return d.toDateString() === new Date().toDateString() ? time.format(d) : date.format(d)
}
function getSetting(key) { try { return localStorage.getItem(key) } catch { return null } }
function putSetting(key, value) { try { localStorage.setItem(key, value) } catch {} }
const soundSetting = 'dsh-creator-desk:table-sounds'
// The destination session can mount a new table while a card is opening.
const openingChats = new Map()

export async function openTableChat(panel, from, target, navigate) {
  const request = { from, target }
  openingChats.set(panel, request)
  try {
    const result = await navigate()
    if (result !== false && target && target === from) {
      window.dispatchEvent(new CustomEvent('dsh:desk:note', { detail: { sessionId: target } }))
    }
    return result
  } finally {
    requestAnimationFrame(() => {
      if (openingChats.get(panel) === request) openingChats.delete(panel)
    })
  }
}

function selectNativeChat(anchor) {
  // The host pins its native chat as the first tab, even in a narrow pane.
  const content = anchor?.closest('[data-conversation-content]')
  const tab = content?.parentElement?.querySelector(':scope > [data-slot="conversation.header"] [data-conversation-tabs] > [role=tab]')
  if (tab?.getAttribute('aria-selected') === 'false') tab.click()
}

function useCue(active) {
  const [enabled, setEnabled] = useState(() => getSetting(soundSetting) === 'true')
  const context = useRef(null)
  useEffect(() => {
    if (active) setEnabled(getSetting(soundSetting) === 'true')
    return () => { context.current?.close().catch(() => {}); context.current = null }
  }, [active])
  function play() {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext
      if (!Audio) return
      const ctx = context.current ??= new Audio()
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      const tone = ctx.createOscillator(), gain = ctx.createGain(), now = ctx.currentTime
      tone.frequency.value = 570
      gain.gain.setValueAtTime(.024, now)
      gain.gain.exponentialRampToValueAtTime(.0001, now + .065)
      tone.connect(gain); gain.connect(ctx.destination); tone.start(now); tone.stop(now + .07)
      tone.onended = () => { tone.disconnect(); gain.disconnect() }
    } catch {}
  }
  return { enabled, toggle() { putSetting(soundSetting, String(!enabled)); setEnabled(!enabled); if (!enabled) play() }, acknowledge() { if (enabled) play() } }
}

function Rail({ rows, config, sessionId, openChat, newChat, chatId, busy, hidden, id }) {
  const rail = useRef(null)
  useEffect(() => hidden ? undefined : bindRail(rail.current), [hidden])
  const selected = rows.findIndex(row => row.sessionId === sessionId)
  useLayoutEffect(() => {
    if (hidden || selected < 0) return
    const node = rail.current
    const card = node?.querySelector('[aria-current="true"]')
    if (!card) return
    // ResizeObserver delivers the first measurement after the new conversation has been laid out.
    const ready = new ResizeObserver(() => {
      ready.disconnect()
      const a = node.getBoundingClientRect(), b = card.getBoundingClientRect()
      if (b.right > a.right - 8 || b.left < a.left + 8) node.scrollLeft += b.left - a.left - (a.width - b.width) / 2
    })
    ready.observe(node)
    return () => ready.disconnect()
  }, [sessionId, selected, hidden])
  const count = rows.length + (newChat ? 1 : 0)
  const sag = index => Math.round(16 * (1 - ((2 * index + 1) / count - 1) ** 2))
  return <div className="rt-rail" hidden={hidden} id={id} ref={rail} role="group" aria-label="当前工作台对话挂绳" aria-keyshortcuts="ArrowLeft ArrowRight">
    <div className="rt-line">
      <svg viewBox="0 0 1000 50" preserveAspectRatio="none" aria-hidden="true"><path d="M0 10 Q500 42 1000 10"/><path d="M0 10 Q500 42 1000 10"/></svg>
      <div className="rt-cards">{rows.map((row, i) => {
        const current = row.sessionId === sessionId
        const fullTitle = title(row)
        const when = stamp(row)
        const tag = kinds[row.form] || kinds[row.kind] || accentTag[config.accent] || '对话'
        return <button key={row.sessionId} type="button" className="rt-card" data-form={row.form} disabled={busy} title={fullTitle} aria-label={fullTitle}
          aria-current={current || undefined} aria-controls={chatId} style={{ '--sag': sag(i) + 'px', '--tilt': (i % 3 - 1) + 'deg' }}
          onClick={() => openChat(row)}>
          <i aria-hidden="true" className="rt-peg"/><span className="rt-slip"><span className="rt-slot">{tag}</span><strong>{fullTitle}</strong>
          <small>{config.accent !== 'desk' && names[sourceKind(row)]}{config.accent !== 'desk' && when && ' · '}{when}</small></span>
        </button>
      })}{newChat && <button type="button" className="rt-card rt-new" style={{ '--sag': sag(count - 1) + 'px' }} aria-label="新对话" title="新对话" disabled={busy} onClick={newChat}><i className="rt-peg" aria-hidden="true"/><span className="rt-slip">＋</span></button>}</div>
    </div>
  </div>
}

function Directory({ rows, config, sessionId, openChat, chatId, run, busy, close, input, commands, onCommand }) {
  const [tab, setTab] = useState('recent'), [query, setQuery] = useState(''), [source, setSource] = useState('')
  const [confirmDelete, setConfirmDelete] = useState('')
  useEffect(() => { input.current?.focus() }, [input])
  const professional = config.accent !== 'desk'
  const term = query.trim().toLocaleLowerCase()
  const filtered = rows.filter(row => (term || tab === (row.archived ? 'archived' : 'recent')) && (!source || sourceKind(row) === source)
    && (!row.blank || row.sessionId === sessionId || row.archived)
    && [title(row), row.artifactTitle, row.source?.title].some(value => value?.toLocaleLowerCase().includes(term)))
  const skills = onCommand && (term || tab === 'skills') ? commands.filter(item =>
    [item.name, item.title, item.hint].join(' ').toLocaleLowerCase().includes(term)) : []
  const tabs = [['recent','最近对话'],['archived','已归档'], ...(onCommand ? [['skills','技能']] : [])]
  const navigate = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    if (event.isComposing || event.nativeEvent?.isComposing || !['Enter','ArrowDown','ArrowUp'].includes(event.key)) return
    const choices = [...event.currentTarget.querySelectorAll('li .rt-index-title:not(:disabled)')]
    const current = choices.indexOf(document.activeElement)
    if (document.activeElement !== input.current && current < 0) return
    if (event.key === 'Enter' && document.activeElement === input.current && choices.length) {
      event.preventDefault(); event.stopPropagation(); choices[0].click()
    } else if (choices.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault(); event.stopPropagation()
      if (current === 0 && event.key === 'ArrowUp') input.current?.focus()
      else {
        const step = event.key === 'ArrowDown' ? 1 : -1
        const next = current < 0 ? (step > 0 ? 0 : choices.length - 1) : (current + step + choices.length) % choices.length
        choices[next].focus()
      }
    }
  }
  return <section className="rt-index" aria-label="对话目录" onKeyDown={navigate}>
    <div className="rt-index-tools">
      <div className="rt-index-tabs">{tabs.map(([id,label]) => <button key={id} type="button" aria-pressed={!term && tab === id}
        onClick={() => { setTab(id); setQuery(''); setConfirmDelete('') }}>{label}</button>)}</div>
      {professional && (term || tab !== 'skills') && <select aria-label="对话来源" value={source} onChange={event => setSource(event.target.value)}>
        <option value="">全部来源</option>{Object.entries(names).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select>}
      <input ref={input} type="search" placeholder={onCommand ? '查找对话或技能' : '查找对话'} aria-label="搜索本台对话" value={query} onChange={event => setQuery(event.target.value)}/>
    </div>
    {(filtered.length > 0 || skills.length > 0) ? <ul>{filtered.map(row => {
      const archive = Boolean(row.archived)
      const canOpen = !row.archived || row.legacy || config.openArchived
      const current = row.sessionId === sessionId
      return <li key={row.sessionId}>
        <button type="button" className="rt-index-title" aria-current={current || undefined} aria-controls={chatId} disabled={busy || !canOpen}
          onClick={() => openChat(row)}>
          <b>{title(row)}</b><small>{[term && archive && '已归档', professional && names[sourceKind(row)], row.source?.title,
            term && row.artifactTitle !== title(row) && row.artifactTitle, stamp(row)].filter(Boolean).join(' · ')}</small>
        </button>
        {!row.legacy && !row.virtual && (archive ? config.restoreChat : config.archiveChat) && <button type="button" disabled={busy} aria-label={(archive ? '恢复 ' : '归档 ') + title(row)}
          onClick={() => run(async () => { await (archive ? config.restoreChat : config.archiveChat)(row); input.current?.focus() })}>{archive ? '恢复' : '归档'}</button>}
        {archive && config.deleteChat && <>{confirmDelete === row.sessionId ? <>
          <button type="button" disabled={busy} onClick={() => run(async () => { await config.deleteChat(row); setConfirmDelete(''); input.current?.focus() })}>确认删除</button>
          <button type="button" onClick={() => setConfirmDelete('')}>取消</button></> : <button type="button" disabled={busy} aria-label={'删除 ' + title(row)} onClick={() => setConfirmDelete(row.sessionId)}>删除</button>}</>}
      </li>
    })}{skills.map(item => <li key={'skill:' + item.name}>
      <button type="button" className="rt-index-title" disabled={busy} onClick={() => run(() => onCommand(item))}>
        <b>{item.title || item.name}</b><small>{term ? '技能 · ' : ''}{item.hint || item.name}</small>
      </button>
    </li>)}</ul> : <p role="status">{config.loadingConversations?.() ? '正在读取对话…' : term ? '没有匹配的结果' : tab === 'skills' ? '当前没有可用技能' : source ? '没有匹配的对话' : tab === 'archived' ? '还没有归档对话' : '还没有对话'}</p>}
  </section>
}

// Keep both surfaces mounted so switching the right pane preserves drafts and playback.
export function DeskTable({ config, object, sessionId, switchDesk, frameRef, frameProps = {}, chat, result, extras, onSource, sourceLabel, commands = [], onCommand }) {
  const active = Boolean(object), uid = useId(), directoryButton = useRef(null), menu = useRef(null)
  const chatId = uid + '-chat', directoryId = uid + '-directory'
  const canvas = useRef(null)
  useLayoutEffect(() => active ? watchPreviewMedia(canvas.current) : undefined, [active, sessionId])
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    if (!active) return
    const desk = canvas.current.parentElement
    const update = () => setNarrow(desk.clientWidth < 820)
    update()
    const resize = new ResizeObserver(update)
    resize.observe(desk)
    return () => resize.disconnect()
  }, [active])
  const [selection, setSelection] = useState(null)
  const [folded, setFolded] = useState(null), [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), pending = useRef(false)
  const rows = active ? (config.conversations?.() || []) : []
  const current = rows.find(row => row.sessionId === sessionId)
  const request = openingChats.get(config.id)
  const transferred = Boolean(request && (request.target ? request.target === sessionId : request.from !== sessionId))
  const view = selection?.sessionId === sessionId ? selection.view : 'chat'
  const directory = view === 'directory', chatting = view === 'chat'
  const sideOpen = directory || chatting
  const railFolded = folded ?? (narrow && sideOpen)
  const show = (view, focusChat = false) => setSelection({ sessionId, view, focusChat })
  const restoreDirectory = () => setSelection(previous => previous?.sessionId === sessionId && previous.view === 'directory'
    ? { sessionId, view: previous.before } : previous)
  const showDirectory = () => setSelection(previous => {
    const before = previous?.sessionId === sessionId ? previous.view : 'chat'
    return before === 'directory' ? previous : { sessionId, view: 'directory', before }
  })
  useLayoutEffect(() => {
    if (!active || !transferred) return
    openingChats.delete(config.id)
    show('chat', true)
  }, [active, config.id, sessionId, transferred])
  useLayoutEffect(() => {
    if (!active || !chatting) return
    selectNativeChat(directoryButton.current)
    if (selection?.focusChat) document.getElementById(chatId)?.focus({ preventScroll: true })
  }, [active, chatting, sessionId, selection, chatId])
  const onDirectoryChange = config.onDirectoryChange
  useEffect(() => {
    if (!active || !directory || !onDirectoryChange) return
    let current = true
    setError('')
    Promise.resolve().then(() => current && onDirectoryChange(true)).catch(cause => {
      if (current) setError(cause?.message || '读取对话目录失败，请重试。')
    })
    return () => {
      current = false
      Promise.resolve().then(() => onDirectoryChange(false)).catch(() => {})
    }
  }, [active, directory, onDirectoryChange])
  const searchRef = useRef(null), cue = useCue(active)
  const collapseSide = () => { show('result'); directoryButton.current?.focus() }
  const closeDirectory = () => { restoreDirectory(); directoryButton.current?.focus() }
  useEffect(() => {
    setMenuOpen(false); setError('')
  }, [sessionId, active])
  useEffect(() => {
    if (!active) return
    const search = event => {
      if (event.key?.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing) return
      if (!directoryButton.current?.getClientRects().length || event.target?.closest?.('[role="dialog"],[aria-modal="true"]')) return
      event.preventDefault(); event.stopImmediatePropagation()
      setMenuOpen(false); showDirectory(); searchRef.current?.focus()
    }
    document.addEventListener('keydown', search, true)
    const reveal = ({detail}) => { if (detail?.sessionId === sessionId) show('chat') }
    const result = ({detail}) => { if (detail?.sessionId === sessionId) restoreDirectory() }
    window.addEventListener('dsh:desk:note', reveal)
    window.addEventListener('dsh:desk:result', result)
    window.addEventListener('dsh:workbench:receipt-show', result)
    return () => {
      document.removeEventListener('keydown', search, true)
      window.removeEventListener('dsh:desk:note', reveal)
      window.removeEventListener('dsh:desk:result', result)
      window.removeEventListener('dsh:workbench:receipt-show', result)
    }
  }, [sessionId, active])
  useEffect(() => {
    if (!menuOpen) return
    const close = e => { if (!menu.current?.contains(e.target)) setMenuOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuOpen])
  const run = async action => {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    try { cue.acknowledge(); await action() } catch (cause) { setError(cause?.message || '操作没有完成，请重试。') }
    finally { pending.current = false; setBusy(false) }
  }
  const openChat = row => run(async () => {
    if (row.sessionId === sessionId) {
      show('chat', true)
      return
    }
    await openTableChat(config.id, sessionId, row.virtual ? undefined : row.sessionId, () => config.openChat(row))
  })
  const newChat = config.newChat && (() => run(async () => {
    show('chat')
    await config.newChat()
  }))
  const shownRows = rows.filter(row => !row.archived && (!row.blank || row.sessionId === sessionId))
  const pages = active ? (config.pages?.() || []) : []
  const currentPage = pages.length ? config.page?.(object) : ''
  const chatProps = active ? { id: chatId, hidden: !chatting, tabIndex: -1, 'data-rope-chat': '', role: 'region', 'aria-label': '对话' } : {}
  const liveChat = React.isValidElement(chat) && typeof chat.type === 'string'
    ? React.cloneElement(chat, { ...chatProps, key: 'native-chat', 'aria-label': chat.props['aria-label'] || chatProps['aria-label'] })
    : <div key="native-chat" {...chatProps} style={!active ? {display:'contents'} : undefined}>{chat}</div>
  return <div {...frameProps} ref={frameRef} className={[frameProps.className, active && 'rope-table'].filter(Boolean).join(' ')}
    data-rope-active={active ? config.accent : undefined} data-rope-session={active ? sessionId : undefined} data-rope-view={active ? view : undefined}
    data-rope-narrow={active && narrow ? '' : undefined}>
    {active && <><div className="rt-toolbar" data-window-drag="true">
      <div className="rt-switch" ref={menu} onKeyDown={e=>{ if(e.key==='Escape'){setMenuOpen(false);menu.current?.querySelector('button')?.focus()} }}>
        <button type="button" aria-controls={uid+'-menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
          <i aria-hidden="true"/><b>{config.name}</b><span className="rt-chevron" aria-hidden="true">⌄</span></button>
        {menuOpen && <div className="rt-menu" id={uid+'-menu'} aria-label="切换工作台">{studios.map(s=>
          <button key={s.id} type="button" disabled={busy} aria-current={s.accent === config.accent ? 'page' : undefined} onClick={()=>{setMenuOpen(false); if(s.accent !== config.accent)run(()=>switchRelatedStudio(s.id, config.accent === 'desk' && object?.kind === 'draft' ? {kind:'creator', id:object.id, sessionId} : current?.source || object?.source, switchDesk, {panel:config.id, sessionId, active:() => menu.current?.isConnected && !!menu.current.closest('[data-rope-active]')}))}}>{s.name}</button>)}
          <button type="button" className="rt-exit" onClick={() => { setMenuOpen(false); switchDesk('plugins') }}>返回 DSH</button>
        </div>}
      </div>
      {pages.length > 0 && <nav aria-label="工作台页面" className="rt-pages">{pages.map(p=><button type="button" key={p.id}
        aria-current={currentPage===p.id?'page':undefined} onClick={()=>{restoreDirectory();config.openPage(p.id)}}>{p.label}</button>)}</nav>}
      <button type="button" className="rt-index-toggle" ref={directoryButton} aria-controls={directoryId} aria-expanded={directory} title="查找对话或技能" aria-keyshortcuts="Meta+K Control+K" onClick={directory ? closeDirectory : showDirectory}>▤　对话目录 <kbd aria-hidden="true">{/Mac|iPad|iPhone/.test(globalThis.navigator?.platform || '') ? '⌘K' : 'Ctrl K'}</kbd></button>
      <button className="rt-cue" type="button" aria-label="操作提示音" title={cue.enabled ? '关闭操作提示音' : '开启操作提示音'} aria-pressed={cue.enabled} onClick={cue.toggle}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 8h3l4-3v10l-4-3H3z"/>{cue.enabled ? <path d="M13 7q3 3 0 6m2-8q5 5 0 10"/> : <path d="m13 8 4 4m0-4-4 4"/>}
        </svg>
      </button>
    </div>
    <Rail rows={shownRows} config={config} sessionId={sessionId} hidden={railFolded} id={uid+'-rail'} busy={busy}
      openChat={openChat} newChat={newChat} chatId={chatId}/>
    <div className="rt-rail-foot">
      <button type="button" className="rt-index-open" aria-controls={directoryId} aria-expanded={directory}
        title="查找对话或技能" aria-keyshortcuts="Meta+K Control+K" onClick={directory ? closeDirectory : showDirectory}>
        ▤ 对话 <b>{rows.length}</b><kbd aria-hidden="true">{/Mac|iPad|iPhone/.test(globalThis.navigator?.platform || '') ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      {onSource && <button type="button" className="rt-origin" disabled={busy} onClick={()=>run(onSource)}>↩ {sourceLabel || '来源对话'}</button>}
      <button type="button" aria-controls={uid+'-rail'} aria-expanded={!railFolded} onClick={()=>setFolded(!railFolded)}>{railFolded?'展绳 ↓':'收绳 ↑'}</button>
    </div>
    {error && <p className="rt-error" role="alert">{error}</p>}
    <div className="rt-canvas" ref={canvas}>{result}</div>
    {sideOpen && <div className="rt-side-head">
      {chatting && <span>对话</span>}
      {chatting && config.accent !== 'image' && <button className="rt-resume-chat" type="button" onClick={event => {
        selectNativeChat(event.currentTarget)
        directoryButton.current?.closest('[data-rope-active]')?.querySelector('[data-composer-input]')?.focus()
      }}>返回消息</button>}
      <button type="button" className="rt-side-close" aria-label={directory ? '收起目录' : '收起对话'} onClick={collapseSide}><span aria-hidden="true">×</span></button>
    </div>}
    <div className="rt-directory" id={directoryId} hidden={!directory}>{directory && <Directory rows={rows} config={config} sessionId={sessionId} openChat={openChat} chatId={chatId} run={run} busy={busy} close={closeDirectory}
      input={searchRef} commands={commands} onCommand={onCommand && (item => { restoreDirectory(); return onCommand(item) })}/>}</div></>}
    {liveChat}{extras}
  </div>
}
