import { switchRelatedStudio } from '../studios/related-navigation.js'
import { watchPreviewMedia } from './preview-media.js'
import { BIcon } from '../boardui/boardui-icons.jsx'
import { openMediaProvidersSettings, useBoardShellTakeover, useBoardTheme } from '../boardui/boardui-theme.js'
import React, { useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'

const studios = [
  { id: 'media-desk', accent: 'desk', label: '自媒体', name: '自媒体工作台', icon: 'home' },
  { id: 'hypit-workbench', accent: 'video', label: '视频', name: '视频工作台', icon: 'video' },
  { id: 'voice-workbench', accent: 'voice', label: '声音', name: '声音工作台', icon: 'waveform' },
  { id: 'image-workbench', accent: 'image', label: '生图', name: '生图工作台', icon: 'images' },
]

const PAGE_ICONS = {
  home: 'home',
  inbox: 'inbox',
  write: 'file',
  cal: 'calendar',
  review: 'chart',
  study: 'book',
}

const NEW_LABELS = {
  desk: '新稿件',
  voice: '新配音',
  image: '新生图',
  video: '新视频',
}

const SEARCH_PLACEHOLDERS = {
  desk: '搜索稿件、技能',
  voice: '搜索配音、音色',
  image: '搜索画作、会话',
  video: '搜索视频',
}

const names = { creator: '来自自媒体', dsh: '来自项目', own: '独立工程', unknown: '来源未记录' }
const kinds = { video: '视频', image: '图文', note: '图文', article: '长文', text: '长文', voice: '声音', draft: '稿件', study: '拆解' }
const accentTag = { desk: '稿件', image: '生图', voice: '声音', video: '视频' }
const dateFmt = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })

function sourceKind(row) {
  const kind = row.source?.kind
  if (kind === 'creator' || kind === 'dsh') return kind
  return kind === 'standalone' || row.id === 'home' || row.blank ? 'own' : 'unknown'
}

function title(row) {
  return String(row?.title || row?.conversationTitle || '新对话').replace(/^当前\s*·\s*/u, '')
}

function stamp(row, todayStr = new Date().toDateString()) {
  const d = new Date(row.activityAt || row.updatedAt || NaN)
  if (!Number.isFinite(+d)) return ''
  return d.toDateString() === todayStr ? timeFmt.format(d) : dateFmt.format(d)
}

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
  const content = anchor?.closest('[data-conversation-content]')
  const tab = content?.parentElement?.querySelector(':scope > [data-slot="conversation.header"] [data-conversation-tabs] > [role=tab]')
  if (tab?.getAttribute('aria-selected') === 'false') tab.click()
}

function Directory({ rows, config, sessionId, openChat, chatId, run, busy, close, input, commands, onCommand }) {
  const [tab, setTab] = useState('recent')
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('')
  const [confirmDelete, setConfirmDelete] = useState('')
  useEffect(() => { input.current?.focus() }, [input])
  const todayStr = new Date().toDateString()
  const professional = config.accent !== 'desk'
  const term = query.trim().toLocaleLowerCase()
  const filtered = rows.filter(row => (term || tab === (row.archived ? 'archived' : 'recent'))
    && (!source || sourceKind(row) === source)
    && (!row.blank || row.sessionId === sessionId || row.archived)
    && [title(row), row.artifactTitle, row.source?.title].some(value => value?.toLocaleLowerCase().includes(term)))
  const skills = onCommand && (term || tab === 'skills')
    ? commands.filter(item => [item.name, item.title, item.hint].join(' ').toLocaleLowerCase().includes(term))
    : []
  const tabs = [['recent', '最近对话'], ['archived', '已归档'], ...(onCommand ? [['skills', '技能']] : [])]
  const navigate = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    if (event.isComposing || event.nativeEvent?.isComposing || !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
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
  return (
    <section className="b-dir-panel" aria-label="对话目录" onKeyDown={navigate}>
      <div className="b-dir-head">
        <div className="b-dir-tabs">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={!term && tab === id}
              onClick={() => { setTab(id); setQuery(''); setConfirmDelete('') }}>{label}</button>
          ))}
        </div>
        {professional && (term || tab !== 'skills') && (
          <select aria-label="对话来源" value={source} onChange={event => setSource(event.target.value)}>
            <option value="">全部来源</option>
            {Object.entries(names).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        )}
        <input ref={input} type="search" placeholder={onCommand ? '查找对话或技能' : '查找对话'} aria-label="搜索本台对话"
          value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      {(filtered.length > 0 || skills.length > 0) ? (
        <ul className="b-dir-list">
          {filtered.map(row => {
            const archive = Boolean(row.archived)
            const canOpen = !row.archived || row.legacy || config.openArchived
            const current = row.sessionId === sessionId
            return (
              <li key={row.sessionId}>
                <button type="button" className="rt-index-title" aria-current={current || undefined} aria-controls={chatId}
                  disabled={busy || !canOpen} onClick={() => openChat(row)}>
                  <b>{title(row)}</b>
                  <small>{[term && archive && '已归档', professional && names[sourceKind(row)], row.source?.title,
                    term && row.artifactTitle !== title(row) && row.artifactTitle, stamp(row, todayStr)].filter(Boolean).join(' · ')}</small>
                </button>
                {!row.legacy && !row.virtual && (archive ? config.restoreChat : config.archiveChat) && (
                  <button type="button" className="b-dir-act" disabled={busy} aria-label={(archive ? '恢复 ' : '归档 ') + title(row)}
                    onClick={() => run(async () => { await (archive ? config.restoreChat : config.archiveChat)(row); input.current?.focus() })}>
                    {archive ? '恢复' : '归档'}
                  </button>
                )}
                {archive && config.deleteChat && (
                  confirmDelete === row.sessionId ? (
                    <>
                      <button type="button" className="b-dir-act" disabled={busy} onClick={() => run(async () => { await config.deleteChat(row); setConfirmDelete(''); input.current?.focus() })}>确认删除</button>
                      <button type="button" className="b-dir-act" onClick={() => setConfirmDelete('')}>取消</button>
                    </>
                  ) : (
                    <button type="button" className="b-dir-act" disabled={busy} aria-label={'删除 ' + title(row)} onClick={() => setConfirmDelete(row.sessionId)}>删除</button>
                  )
                )}
              </li>
            )
          })}
          {skills.map(item => (
            <li key={'skill:' + item.name}>
              <button type="button" className="rt-index-title" disabled={busy} onClick={() => run(() => onCommand(item))}>
                <b>{item.title || item.name}</b>
                <small>{term ? '技能 · ' : ''}{item.hint || item.name}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="side-empty" role="status">
          {config.loadingConversations?.() ? '正在读取对话…' : term ? '没有匹配的结果' : tab === 'skills' ? '当前没有可用技能' : source ? '没有匹配的对话' : tab === 'archived' ? '还没有归档对话' : '还没有对话'}
        </p>
      )}
    </section>
  )
}

function groupRows(rows, accent) {
  if (accent === 'desk') {
    const drafts = rows.filter(r => r.kind !== 'study')
    const studies = rows.filter(r => r.kind === 'study')
    return [
      ...(drafts.length ? [{ id: 'drafts', label: '稿件与对话', icon: 'file', rows: drafts }] : []),
      ...(studies.length ? [{ id: 'studies', label: '爆款拆解', icon: 'book', rows: studies }] : []),
    ]
  }
  const fromDesk = rows.filter(r => sourceKind(r) === 'creator')
  const own = rows.filter(r => sourceKind(r) !== 'creator')
  if (fromDesk.length && own.length) {
    return [
      { id: 'creator', label: '来自自媒体', icon: 'home', rows: fromDesk },
      { id: 'own', label: accent === 'voice' ? '独立声音工程' : '独立生图', icon: accent === 'voice' ? 'waveform' : 'images', rows: own },
    ]
  }
  return rows.length ? [{ id: 'all', label: '', icon: '', rows }] : []
}

// Keep both surfaces mounted so switching views preserves drafts, streams and playback.
export function DeskTable({
  config,
  object,
  sessionId,
  switchDesk,
  frameRef,
  frameProps = {},
  chat,
  result,
  extras,
  onSource,
  sourceLabel,
  commands = [],
  onCommand,
  sidebarItems = [],
  wideResult = false,
  defaultChatHidden = false,
  rpHeader = null,
  rpTitle = '',
}) {
  const active = Boolean(object)
  const uid = useId()
  const directoryButton = useRef(null)
  const searchInputRef = useRef(null)
  const moreWrapRef = useRef(null)
  const chatId = uid + '-chat'
  const directoryId = uid + '-directory'
  const canvas = useRef(null)
  const [dark, setDark] = useBoardTheme()
  const [sideCollapsed, setSideCollapsed] = useState(false)
  const [rpExpanded, setRpExpanded] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const [narrowPane, setNarrowPane] = useState(() => (defaultChatHidden ? 'result' : 'chat'))
  const [sideQuery, setSideQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState('')
  const [selection, setSelection] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const directoryRequested = useRef(false)

  useBoardShellTakeover(active, config.accent, canvas, sessionId)
  useLayoutEffect(() => (active ? watchPreviewMedia(canvas.current) : undefined), [active, sessionId])
  useLayoutEffect(() => {
    if (!active || !canvas.current) return
    const desk = canvas.current.closest('.dsh-boardui') || canvas.current.parentElement
    if (!desk) return
    const update = entries => {
      const width = entries?.[0]?.contentRect?.width ?? desk.clientWidth
      setNarrow(width > 0 && width < 920)
    }
    if (typeof ResizeObserver === 'function') {
      const resize = new ResizeObserver(update)
      resize.observe(desk)
      return () => resize.disconnect()
    }
    update()
  }, [active])

  const rows = active ? (config.conversations?.() || []) : []
  const current = rows.find(row => row.sessionId === sessionId)
  const request = openingChats.get(config.id)
  const transferred = Boolean(request && (request.target ? request.target === sessionId : request.from !== sessionId))

  const pages = active ? (config.pages?.() || []) : []
  const currentPage = pages.length ? config.page?.(object) : ''

  // Reset per-page chat override when switching between desk pages or sessions
  const prevPage = useRef(currentPage)
  const prevSession = useRef(sessionId)
  const prevDefaultChatHidden = useRef(defaultChatHidden)
  useEffect(() => {
    if (prevPage.current !== currentPage || prevSession.current !== sessionId || prevDefaultChatHidden.current !== defaultChatHidden) {
      prevPage.current = currentPage
      prevSession.current = sessionId
      prevDefaultChatHidden.current = defaultChatHidden
      setSelection(prev => (prev && prev.sessionId === sessionId && prev.page !== currentPage ? null : prev))
      setRpExpanded(false)
      setNarrowPane(defaultChatHidden ? 'result' : 'chat')
    }
  }, [currentPage, sessionId, defaultChatHidden])

  const defaultView = defaultChatHidden ? 'result' : 'chat'
  const view = selection && selection.sessionId === sessionId ? selection.view : defaultView
  const directory = view === 'directory'
  const chatting = view === 'chat'
  const chatHidden = !chatting && !directory

  const show = (nextView, focusChat = false) => {
    setSelection({ sessionId, view: nextView, focusChat, page: currentPage })
    if (nextView === 'chat') {
      setRpExpanded(false)
      setNarrowPane('chat')
    } else if (nextView === 'result') {
      setNarrowPane('result')
    }
  }
  const restoreDirectory = () => setSelection(previous => previous && previous.sessionId === sessionId && previous.view === 'directory'
    ? { sessionId, view: previous.before, page: currentPage } : previous)
  const showDirectory = () => setSelection(previous => {
    const before = previous && previous.sessionId === sessionId ? previous.view : defaultView
    return before === 'directory' ? previous : { sessionId, view: 'directory', before, page: currentPage }
  })

  useLayoutEffect(() => {
    if (!active || !transferred) return
    openingChats.delete(config.id)
    show('chat', true)
  }, [active, config.id, sessionId, transferred])

  useLayoutEffect(() => {
    if (!active || !chatting) return
    selectNativeChat(directoryButton.current || canvas.current)
    if (selection?.focusChat) document.getElementById(chatId)?.focus({ preventScroll: true })
  }, [active, chatting, sessionId, selection, chatId])

  // Lazy load full conversation index ONLY when user opens directory, expands archive, or searches.
  // Debounce search-only activation so rapid typing does not trigger a mid-burst directory fetch.
  const onDirectoryChange = config.onDirectoryChange
  const immediateIndex = active && (directory || showArchived)
  const searchWantsIndex = active && !immediateIndex && sideQuery.trim().length > 0
  const wantsIndex = immediateIndex || searchWantsIndex
  useEffect(() => {
    if (!wantsIndex || !onDirectoryChange) {
      if (directoryRequested.current && onDirectoryChange) {
        directoryRequested.current = false
        Promise.resolve().then(() => onDirectoryChange(false)).catch(() => {})
      }
      return
    }
    let live = true
    const activate = () => {
      if (!live) return
      directoryRequested.current = true
      setError('')
      Promise.resolve().then(() => live && onDirectoryChange(true)).catch(cause => {
        if (live) setError(cause?.message || '读取对话目录失败，请重试。')
      })
    }
    const timer = searchWantsIndex ? setTimeout(activate, 150) : null
    if (!timer) activate()
    return () => {
      live = false
      if (timer) clearTimeout(timer)
      if (directoryRequested.current) {
        directoryRequested.current = false
        Promise.resolve().then(() => onDirectoryChange(false)).catch(() => {})
      }
    }
  }, [wantsIndex, searchWantsIndex, onDirectoryChange])

  const searchRef = useRef(null)
  const collapseSide = () => { show('result') }
  const closeDirectory = () => { restoreDirectory() }

  useEffect(() => {
    setMoreOpen(false)
    setError('')
    setConfirmDelete('')
  }, [sessionId, active])

  useEffect(() => {
    if (!active) return
    const search = event => {
      if (event.key?.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing) return
      if (event.target?.closest?.('[role="dialog"],[aria-modal="true"]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      setMoreOpen(false)
      setSideCollapsed(false)
      if (searchInputRef.current) {
        requestAnimationFrame(() => searchInputRef.current?.focus())
      } else {
        showDirectory()
        requestAnimationFrame(() => searchRef.current?.focus())
      }
    }
    document.addEventListener('keydown', search, true)
    const reveal = ({ detail }) => { if (detail?.sessionId === sessionId) show('chat', true) }
    const onResult = ({ detail }) => { if (detail?.sessionId === sessionId) restoreDirectory() }
    window.addEventListener('dsh:desk:note', reveal)
    window.addEventListener('dsh:desk:result', onResult)
    window.addEventListener('dsh:workbench:receipt-show', onResult)
    return () => {
      document.removeEventListener('keydown', search, true)
      window.removeEventListener('dsh:desk:note', reveal)
      window.removeEventListener('dsh:desk:result', onResult)
      window.removeEventListener('dsh:workbench:receipt-show', onResult)
    }
  }, [sessionId, active, currentPage, defaultView])

  useEffect(() => {
    if (!moreOpen) return
    const close = e => { if (!moreWrapRef.current?.contains(e.target)) setMoreOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [moreOpen])

  const run = async action => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await action() } catch (cause) { setError(cause?.message || '操作没有完成，请重试。') }
    finally { pending.current = false; setBusy(false) }
  }

  const openChat = row => run(async () => {
    setRpExpanded(false)
    if (row.sessionId === sessionId) {
      show('chat', true)
      return
    }
    await openTableChat(config.id, sessionId, row.virtual ? undefined : row.sessionId, () => config.openChat(row))
  })

  const newChat = config.newChat && (() => run(async () => {
    setRpExpanded(false)
    show('chat')
    await config.newChat()
  }))

  const handleSwitchStudio = studio => {
    if (studio.accent === config.accent) return
    run(() => switchRelatedStudio(
      studio.id,
      config.accent === 'desk' && object?.kind === 'draft' ? { kind: 'creator', id: object.id, sessionId } : current?.source || object?.source,
      switchDesk,
      { panel: config.id, sessionId, active: () => Boolean(canvas.current?.isConnected && canvas.current.closest('[data-rope-active]')) },
    ))
  }

  const deferredSideQuery = useDeferredValue(sideQuery)
  const term = deferredSideQuery.trim().toLocaleLowerCase()
  const todayStr = new Date().toDateString()
  const { activeRows, archivedRows, groups, matchedSkills } = useMemo(() => {
    const activeList = []
    const archivedList = []
    for (const row of rows) {
      if (term && ![title(row), row.artifactTitle, row.source?.title].some(v => v?.toLocaleLowerCase().includes(term))) {
        continue
      }
      if (row.archived) archivedList.push(row)
      else if (!row.blank || row.sessionId === sessionId) activeList.push(row)
    }
    const skillsList = term && onCommand
      ? commands.filter(item => [item.name, item.title, item.hint].join(' ').toLocaleLowerCase().includes(term)).slice(0, 6)
      : []
    return {
      activeRows: activeList,
      archivedRows: archivedList,
      groups: groupRows(activeList, config.accent),
      matchedSkills: skillsList,
    }
  }, [rows, sessionId, term, config.accent, onCommand, commands])

  const studioMeta = studios.find(s => s.accent === config.accent) || studios[0]
  const currentTitle = current ? title(current) : (object?.title || config.name)
  const activePageObj = pages.find(p => p.id === currentPage)
  const displayRpTitle = rpTitle || (activePageObj ? activePageObj.label : '')

  const chatProps = active ? { id: chatId, hidden: !chatting, tabIndex: -1, 'data-rope-chat': '', role: 'region', 'aria-label': '对话' } : {}
  const liveChat = React.isValidElement(chat) && typeof chat.type === 'string'
    ? React.cloneElement(chat, { ...chatProps, key: 'native-chat', 'aria-label': chat.props['aria-label'] || chatProps['aria-label'] })
    : <div key="native-chat" {...chatProps} style={!active ? { display: 'contents' } : undefined}>{chat}</div>

  const shellClasses = [
    frameProps.className,
    active && 'rope-table',
    active && 'dsh-boardui',
    active && dark && 'dark',
    active && sideCollapsed && 'is-side-collapsed',
    active && rpExpanded && 'is-rp-expanded',
    active && chatHidden && 'is-chat-hidden',
    active && wideResult && 'is-rp-wide',
    active && narrow && 'is-narrow',
  ].filter(Boolean).join(' ')

  const isMac = /Mac|iPad|iPhone/.test(globalThis.navigator?.platform || '')

  return (
    <div
      {...frameProps}
      ref={frameRef}
      className={shellClasses}
      style={!active ? { display: 'contents', ...frameProps?.style } : frameProps?.style}
      data-boardui-active={active ? config.accent : undefined}
      data-theme={active ? (dark ? 'dark' : 'light') : undefined}
      data-rope-active={active ? config.accent : undefined}
      data-rope-session={active ? sessionId : undefined}
      data-rope-view={active ? view : undefined}
      data-rope-narrow={active && narrow ? '' : undefined}
      data-narrow-pane={active && narrow ? narrowPane : undefined}
    >
      {active && (
        <aside className="b-sidebar" aria-label={config.name + '导航'}>
          <div className="side-top">
            <div className="win-row" data-window-drag="true">
              <button type="button" className="b-icon-btn" title="收起侧栏" aria-label="收起侧栏" onClick={() => setSideCollapsed(true)}>
                <BIcon name="panel" size={18} />
              </button>
            </div>

            <div className="b-seg wb" role="tablist" aria-label="切换工作台">
              {studios.map(s => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={s.accent === config.accent}
                  className={s.accent === config.accent ? 'is-on' : ''}
                  disabled={busy}
                  onClick={() => handleSwitchStudio(s)}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <label className="b-search">
              <BIcon name="search" size={16} className="sm" />
              <input
                ref={searchInputRef}
                type="search"
                placeholder={SEARCH_PLACEHOLDERS[config.accent] || '搜索'}
                aria-label="搜索本台对话"
                value={sideQuery}
                onChange={e => setSideQuery(e.target.value)}
              />
              {sideQuery ? (
                <button type="button" className="vw-search-clear" aria-label="清空搜索" onClick={() => setSideQuery('')}>
                  <BIcon name="x" size={14} className="xs" />
                </button>
              ) : (
                <span className="b-kbd">{isMac ? '⌘K' : 'Ctrl K'}</span>
              )}
            </label>

            <div className="b-nav">
              {newChat && (
                <button type="button" className="b-nav-item" disabled={busy} onClick={newChat}>
                  <BIcon name="plus" size={18} />
                  <span>{NEW_LABELS[config.accent] || '新对话'}</span>
                </button>
              )}
              {sidebarItems.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`b-nav-item${item.active ? ' is-active' : ''}`}
                  disabled={busy || item.disabled}
                  title={item.title || item.label}
                  onClick={item.onClick}
                >
                  {item.icon && <BIcon name={item.icon} size={18} />}
                  <span>{item.label}</span>
                  {item.dot && <span className={`b-dot ${item.dot}`} aria-hidden="true" />}
                  {item.count !== undefined && item.count !== '' && <span className="count num">{item.count}</span>}
                </button>
              ))}
            </div>

            {pages.length > 0 && (
              <nav aria-label="工作台页面" className="b-nav" style={{ marginTop: 4 }}>
                {pages.map(p => (
                  <button
                    type="button"
                    key={p.id}
                    className={`b-nav-item${currentPage === p.id ? ' is-active' : ''}`}
                    aria-current={currentPage === p.id ? 'page' : undefined}
                    onClick={() => { restoreDirectory(); config.openPage(p.id) }}
                  >
                    <BIcon name={PAGE_ICONS[p.id] || 'file'} size={18} />
                    <span>{p.label}</span>
                    {Number(p.count) > 0 && <span className="count num">{p.count}</span>}
                  </button>
                ))}
              </nav>
            )}

            <div className="b-section-label">
              <span>{config.accent === 'desk' ? '最近稿件' : config.accent === 'voice' ? '声音任务' : '生图会话'}</span>
              <span className="num">{activeRows.length}</span>
            </div>

            <div className="side-tree-wrap scroll">
              {matchedSkills.length > 0 && (
                <div className="tree" style={{ marginBottom: 8 }}>
                  <div className="folder"><BIcon name="sparkles" size={14} className="xs" /><span>匹配技能</span></div>
                  {matchedSkills.map(item => (
                    <div key={'sk:' + item.name} className="b-thread-row flat">
                      <button type="button" className="b-thread" disabled={busy} onClick={() => { setSideQuery(''); show('chat', true); run(() => onCommand(item)) }}>
                        <span className="label">{item.title || item.name}</span>
                        <span className="b-time">技能</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="tree">
                {groups.map(group => (
                  <React.Fragment key={group.id}>
                    {group.label && (
                      <div className="folder">
                        {group.icon && <BIcon name={group.icon} size={14} className="xs" />}
                        <span>{group.label}</span>
                      </div>
                    )}
                    {group.rows.map((row, i) => {
                      const isCurrent = row.sessionId === sessionId
                      const fullTitle = title(row)
                      const tag = config.accent === 'desk'
                        ? (kinds[row.form] || kinds[row.kind] || accentTag.desk)
                        : stamp(row, todayStr)
                      return (
                        <div key={row.sessionId} className={`b-thread-row${!group.label ? ' flat' : ''}${i === group.rows.length - 1 ? ' last' : ''}`}>
                          <button
                            type="button"
                            className={`b-thread${isCurrent ? ' is-active' : ''}`}
                            aria-current={isCurrent || undefined}
                            aria-controls={chatId}
                            title={fullTitle}
                            disabled={busy}
                            onClick={() => openChat(row)}
                          >
                            <span className="label">{fullTitle}</span>
                            {tag && <span className="b-time">{tag}</span>}
                          </button>
                          {!row.legacy && !row.virtual && config.archiveChat && (
                            <button
                              type="button"
                              className="b-thread-act"
                              title="归档"
                              aria-label={'归档 ' + fullTitle}
                              disabled={busy}
                              onClick={e => { e.stopPropagation(); run(() => config.archiveChat(row)) }}
                            >
                              <BIcon name="archive" size={14} className="xs" />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </React.Fragment>
                ))}
                {!groups.length && !matchedSkills.length && (
                  <p className="side-empty">
                    {config.loadingConversations?.() ? '正在读取…' : term ? '没有匹配的条目' : '还没有记录'}
                  </p>
                )}
              </div>

              {(archivedRows.length > 0 || showArchived) && (
                <div>
                  <button type="button" className="side-archive-toggle" onClick={() => setShowArchived(v => !v)}>
                    <BIcon name={showArchived ? 'chev-d' : 'chev-r'} size={14} className="xs" />
                    <span>已归档</span>
                    <span className="num" style={{ marginLeft: 'auto' }}>{archivedRows.length}</span>
                  </button>
                  {showArchived && (
                    <div className="tree">
                      {archivedRows.map(row => {
                        const fullTitle = title(row)
                        return (
                          <div key={row.sessionId} className="b-thread-row flat">
                            <button type="button" className="b-thread" disabled={busy || (!row.legacy && !config.openArchived)} onClick={() => openChat(row)}>
                              <span className="label" style={{ opacity: .7 }}>{fullTitle}</span>
                            </button>
                            {!row.legacy && !row.virtual && config.restoreChat && (
                              <button type="button" className="b-thread-act" title="恢复" aria-label={'恢复 ' + fullTitle}
                                disabled={busy} onClick={e => { e.stopPropagation(); run(() => config.restoreChat(row)) }}>
                                <BIcon name="undo" size={14} className="xs" />
                              </button>
                            )}
                            {config.deleteChat && confirmDelete !== row.sessionId && (
                              <button type="button" className="b-thread-act" style={{ right: 34 }} title="删除" aria-label={'删除 ' + fullTitle}
                                disabled={busy} onClick={e => { e.stopPropagation(); setConfirmDelete(row.sessionId) }}>
                                <BIcon name="trash" size={14} className="xs" />
                              </button>
                            )}
                            {config.deleteChat && confirmDelete === row.sessionId && (
                              <button type="button" className="b-thread-act" style={{ width: 'auto', padding: '0 6px' }}
                                disabled={busy} onClick={e => { e.stopPropagation(); run(async () => { await config.deleteChat(row); setConfirmDelete('') }) }}>
                                确认删
                              </button>
                            )}
                          </div>
                        )
                      })}
                      {archivedRows.length === 0 && <p className="side-empty">还没有归档记录</p>}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="side-global">
            <button
              type="button"
              className="b-nav-item side-global-btn"
              title="打开「模型与密钥」插件"
              onClick={() => {
                if (!openMediaProvidersSettings()) {
                  setError('未检测到「接口与密钥」插件，请在 DSH 插件管理中启用后重试。')
                }
              }}
            >
              <BIcon name="key" size={16} className="sm" />
              <span>模型与密钥</span>
              <BIcon name="external" size={14} className="xs side-global-ext" />
            </button>
          </div>

          <div className="side-foot">
            <div className="b-theme-toggle" role="group" aria-label="明暗主题">
              <button type="button" className={!dark ? 'is-on' : ''} aria-label="亮色模式" aria-pressed={!dark} title="亮色模式" onClick={() => setDark(false)}>
                <BIcon name="sun" size={16} className="sm" />
              </button>
              <button type="button" className={dark ? 'is-on' : ''} aria-label="暗色模式" aria-pressed={dark} title="暗色模式" onClick={() => setDark(true)}>
                <BIcon name="moon" size={16} className="sm" />
              </button>
            </div>
            <button type="button" className="side-exit-btn" title="返回 DSH" onClick={() => switchDesk('plugins')}>
              <BIcon name="external" size={14} className="xs" />
              <span>返回 DSH</span>
            </button>
          </div>
        </aside>
      )}

      <main className={active ? 'b-panel vw-b-chat' : 'b-chat-pass'} style={!active ? { display: 'contents' } : undefined} aria-label={active ? config.name + '对话' : undefined}>
        {active && (
          <header className="b-panel-head">
            {(sideCollapsed || narrow) && (
              <button type="button" className="b-icon-btn" title="展开侧栏" aria-label="展开侧栏" onClick={() => setSideCollapsed(v => !v)}>
                <BIcon name="panel" size={18} />
              </button>
            )}
            <div className="b-crumb">
              <BIcon name={studioMeta.icon} size={16} className="sm" />
              <span>{config.agentName || config.name}</span>
              <BIcon name="chev-r" size={14} className="xs" />
              <b>{currentTitle}</b>
            </div>
            <span className="grow" />
            {narrow && (
              <div className="b-seg vw-narrow-switch" role="tablist" aria-label="视图切换">
                <button type="button" role="tab" className={narrowPane === 'chat' ? 'is-on' : ''} onClick={() => setNarrowPane('chat')}>对话</button>
                <button type="button" role="tab" className={narrowPane === 'result' ? 'is-on' : ''} onClick={() => setNarrowPane('result')}>画布</button>
              </div>
            )}
            {onSource && (
              <button type="button" className="vw-b-source-btn" title={sourceLabel || '回到来源对话'} disabled={busy} onClick={() => run(onSource)}>
                <BIcon name="external" size={14} className="xs" />
                <span>{sourceLabel || '回到原稿'}</span>
              </button>
            )}
            <button
              type="button"
              className={`b-icon-btn${directory ? ' is-on' : ''}`}
              ref={directoryButton}
              aria-controls={directoryId}
              aria-expanded={directory}
              title={onCommand ? '对话与技能目录 (⌘K)' : '全部对话目录 (⌘K)'}
              aria-label="对话目录"
              onClick={directory ? closeDirectory : showDirectory}
            >
              <BIcon name="list" size={18} />
            </button>
            {newChat && (
              <button type="button" className="b-icon-btn" title={NEW_LABELS[config.accent] || '新对话'} aria-label="新对话" disabled={busy} onClick={newChat}>
                <BIcon name="plus" size={18} />
              </button>
            )}
            <div className="vw-b-more-wrap" ref={moreWrapRef}>
              <button type="button" className="b-icon-btn" title="更多" aria-label="更多" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen(v => !v)}>
                <BIcon name="more" size={18} />
              </button>
              {moreOpen && (
                <div className="pop" role="menu">
                  <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); collapseSide() }}>
                    <BIcon name="expand" size={16} className="sm" />
                    <span>收起对话，放大画布</span>
                  </button>
                  {config.accent !== 'image' && (
                    <button type="button" role="menuitem" onClick={event => {
                      setMoreOpen(false)
                      selectNativeChat(event.currentTarget)
                      canvas.current?.closest('[data-rope-active]')?.querySelector('[data-composer-input]')?.focus()
                    }}>
                      <BIcon name="message" size={16} className="sm" />
                      <span>聚焦原生输入框</span>
                    </button>
                  )}
                  {current && !current.legacy && !current.virtual && config.archiveChat && (
                    <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); run(() => config.archiveChat(current)) }}>
                      <BIcon name="archive" size={16} className="sm" />
                      <span>归档当前对话</span>
                    </button>
                  )}
                  <div className="pop-sep" />
                  <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); switchDesk('plugins') }}>
                    <BIcon name="external" size={16} className="sm" />
                    <span>返回 DSH</span>
                  </button>
                </div>
              )}
            </div>
          </header>
        )}

        {active && error && (
          <div style={{ padding: '0 16px 8px' }}>
            <div className="b-notice err" role="alert">
              <BIcon name="alert" size={16} className="sm" />
              <span>{error}</span>
            </div>
          </div>
        )}

        <div className={active ? 'vw-b-chat-body' : 'b-chat-pass'} style={!active ? { display: 'contents' } : undefined}>
          {liveChat}{extras}
          {active && (
            <div id={directoryId} hidden={!directory} style={{ display: directory ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              {directory && (
                <Directory
                  rows={rows}
                  config={config}
                  sessionId={sessionId}
                  openChat={openChat}
                  chatId={chatId}
                  run={run}
                  busy={busy}
                  close={closeDirectory}
                  input={searchRef}
                  commands={commands}
                  onCommand={onCommand && (item => { restoreDirectory(); return onCommand(item) })}
                />
              )}
            </div>
          )}
        </div>
      </main>

      {active && (
        <aside className="rp" aria-label={config.name + '工作区'}>
          {(sideCollapsed || chatHidden || rpExpanded || narrow || rpHeader || displayRpTitle) && (
            <header className="rp-head">
              {(sideCollapsed && (chatHidden || rpExpanded || narrow)) && (
                <button type="button" className="b-icon-btn" title="展开侧栏" aria-label="展开侧栏" onClick={() => setSideCollapsed(false)}>
                  <BIcon name="panel" size={18} />
                </button>
              )}
              {displayRpTitle && <span className="rp-title">{displayRpTitle}</span>}
              {rpHeader}
              <span className="grow" />
              {narrow && (
                <div className="b-seg vw-narrow-switch" role="tablist" aria-label="视图切换">
                  <button type="button" role="tab" className={narrowPane === 'chat' ? 'is-on' : ''} onClick={() => setNarrowPane('chat')}>对话</button>
                  <button type="button" role="tab" className={narrowPane === 'result' ? 'is-on' : ''} onClick={() => setNarrowPane('result')}>画布</button>
                </div>
              )}
              {(chatHidden || rpExpanded) && (
                <button type="button" className="b-btn sm pill primary" onClick={() => show('chat', true)}>
                  <BIcon name="sparkles" size={14} className="xs" />
                  <span>呼出{config.agentName || '对话'}</span>
                </button>
              )}
              {!narrow && !chatHidden && (
                <button
                  type="button"
                  className="b-icon-btn"
                  title={rpExpanded ? '还原三栏视图' : '放大画布'}
                  aria-label={rpExpanded ? '还原三栏视图' : '放大画布'}
                  onClick={() => setRpExpanded(v => !v)}
                >
                  <BIcon name={rpExpanded ? 'shrink' : 'expand'} size={18} />
                </button>
              )}
            </header>
          )}
          <div className="rt-canvas" ref={canvas}>{result}</div>
        </aside>
      )}
    </div>
  )
}
