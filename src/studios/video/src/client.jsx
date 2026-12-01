import { registerRelatedStudio, relatedConversation, switchRelatedStudio } from '../../related-navigation.js'
import { observeFrameSession, watchStudioResult } from '../../result-watch.js'
import { resultTarget, revealResult } from '../../ResultTabs.jsx'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { SERVICE } from './typert.js'
import { WorkbenchComposer } from './shell/composer.jsx'
import { watchNotices } from './shell/notifications.js'
import { WorkbenchReceipt, watchWorkbenchReceipts, watchWorkbenchAnswers, watchWorkbenchAgentLabels, SHOW_RECEIPT } from './shell/receipt.jsx'
import { createDock } from './dock.js'
import { installSidebarMask } from '../../../sidebar-mask.js'
import { changesNodes, watchPresence } from '../../../shell/dom-changes.js'
import { putInComposer } from './native-input.js'
import { studioSessionOwnership } from '../../session-ownership.js'
import { VideoResult } from './video-result.jsx'
import { VideoShotReview } from './video-shot-review.jsx'
import { BIcon } from './boardui-icons.jsx'
import { openMediaProvidersSettings, useBoardShellTakeover, useBoardTheme } from '../../../boardui/boardui-theme.js'
import reviewCss from './video-shot-review.css'
import theme from './shell/theme.css'
import ask from './shell/ask.css'
import prototypeTheme from './shell/prototype.css'
import prototypeResults from './prototype-results.css'
import stageCss from './stage/styles/generated.css'
import boarduiCss from './boardui.css'
import css from './video.css'
import { WORKBENCH_VIEW, showWorkbenchView } from './shell/narrow-pane.jsx'

const panel = 'hypit-workbench'
const workspaceCache = panel + ':private-workspaces'
const lastConversation = panel + ':last-conversation'

const STUDIOS = [
  { id: 'media-desk', label: '自媒体' },
  { id: 'hypit-workbench', label: '视频' },
  { id: 'voice-workbench', label: '声音' },
  { id: 'image-workbench', label: '生图' },
]

export const PIPELINES = [
  { id: 'footage', label: '实录剪辑', icon: 'video', desc: '真人出镜口播、软件录屏，逐句删句与精剪', prompt: '新建一条实录剪辑视频：' },
  { id: 'animation', label: '讲解动画', icon: 'shapes', desc: '不出镜知识讲解，选画风看静帧出竖屏动画', prompt: '新建一条讲解动画视频：' },
  { id: 'remake', label: '一比一复刻', icon: 'repeat', desc: '照参考原片逐镜拆解并按镜头复刻', prompt: '新建一条一比一复刻视频：' },
  { id: 'generate', label: 'AI 生视频与成片交付', icon: 'sparkles', desc: '生成镜头片段，或把已有成片交回稿子', prompt: '新建一条 AI 生视频任务：' },
]

const PIPELINE_BY_ID = Object.fromEntries(PIPELINES.map(item => [item.id, item]))

export function inferPipeline(item) {
  if (item?.pipeline && PIPELINE_BY_ID[item.pipeline]) return item.pipeline
  if (item?.kind === 'clip') return 'footage'
  if (item?.kind === 'remake') return 'remake'
  if (item?.kind === 'project') return /动画|讲解|explainer/u.test(item?.title || '') ? 'animation' : 'footage'
  return 'generate'
}

function selectNativeChat(anchor) {
  const content = anchor?.closest('[data-conversation-content]')
  const tab = content?.parentElement?.querySelector(':scope > [data-slot="conversation.header"] [data-conversation-tabs] > [role=tab]')
  if (tab?.getAttribute('aria-selected') === 'false') tab.click()
}

function cleanTitle(row) {
  return String(row?.title || row?.conversationTitle || '新视频').replace(/^当前\s*·\s*/u, '')
}

function isMacPlatform() {
  return /Mac|iPad|iPhone/.test(globalThis.navigator?.platform || '')
}

function AgentProgressCard({ result }) {
  const [folded, setFolded] = useState(false)
  const steps = Array.isArray(result?.progressSteps) && result.progressSteps.length > 0
    ? result.progressSteps
    : result?.phase === 'processing'
      ? [{ label: result?.status || '正在处理视频', status: 'active' }]
      : []
  if (!steps.length) return null
  const remaining = steps.filter(step => step.status !== 'done').length
  const headBase = result?.progressTitle || (result?.status && !/^正在/u.test(result.status) ? result.status : '剪辑进度')
  const headText = remaining > 0 ? `${headBase} 还剩 ${remaining} 步` : `${headBase} 已完成`
  return (
    <div className="vw-b-prog-wrap">
      <div className={`b-progress vw-b-prog${folded ? ' is-folded' : ''}`} role="status" aria-live="polite">
        <div className="b-progress-head">
          {remaining > 0 ? <span className="b-spinner" aria-hidden="true" /> : <BIcon name="check" size={16} />}
          <span>{headText}</span>
          <button
            type="button"
            className="collapse"
            aria-expanded={!folded}
            aria-label={folded ? '展开进度' : '收起进度'}
            title={folded ? '展开进度' : '收起进度'}
            onClick={() => setFolded(value => !value)}
          >
            <BIcon name={folded ? 'plus' : 'minus'} size={14} className="xs" />
          </button>
        </div>
        <div className="steps">
          {steps.map((step, index) => {
            const st = step.status === 'done' ? 'done' : step.status === 'active' ? 'active' : 'pending'
            return (
              <div key={index} className={`b-step is-${st}`}>
                {st === 'active'
                  ? <span className="b-spinner" aria-hidden="true" />
                  : <span className="dot" aria-hidden="true">{st === 'done' ? <BIcon name="check" size={12} /> : null}</span>}
                <span>{step.label}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function BoardWelcome({ onPickPipeline, suggest }) {
  return (
    <section className="vw-b-welcome" aria-label="视频工作台快速开始">
      <h2>这条视频想怎么做？</h2>
      <p>选一条管线开始，或直接把视频拖进对话。</p>
      <div className="vw-b-pipe-grid">
        {PIPELINES.map(pipe => (
          <button key={pipe.id} type="button" className="vw-b-pipe-card" onClick={() => onPickPipeline(pipe)}>
            <span className="vw-b-pipe-ico"><BIcon name={pipe.icon} size={18} /></span>
            <span>
              <b>{pipe.label}</b>
              <span>{pipe.desc}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="vw-b-ideas">
        <button type="button" onClick={() => suggest('删掉口误并出粗剪')}>删掉口误并出粗剪</button>
        <button type="button" onClick={() => suggest('做一条竖屏讲解动画')}>做一条竖屏讲解动画</button>
        <button type="button" onClick={() => suggest('分析原片做一比一复刻')}>分析原片做一比一复刻</button>
      </div>
    </section>
  )
}

export const inject = ['slots', 'remote', 'layout', 'sessions', 'workspaces', 'sidebarRight', 'uiWorkspace']

export async function apply(ctx) {
  let styleNode = null
  const ensureVideoStyle = () => {
    if (styleNode) return
    const bundled = typeof __DSH_VIDEO_STYLE__ === 'string'
    styleNode = document.createElement(bundled ? 'link' : 'style')
    if (bundled) {
      styleNode.rel = 'stylesheet'
      styleNode.href = new URL(__DSH_VIDEO_STYLE__, document.baseURI).href
    } else {
      styleNode.textContent = theme + ask + prototypeTheme + prototypeResults + stageCss + reviewCss + boarduiCss + css
    }
    document.head.append(styleNode)
  }
  ctx.effect(() => () => { styleNode?.remove(); styleNode = null })
  const scope = ctx
  const dock = createDock(ctx)
  const subs = new Set()
  let index = { objects: [], sessions: {} }
  let revision = 0
  let loaded = false
  let refreshing
  let archive = null
  let target = null
  let entryRequest = 0
  let lastSession = ''
  let privateWorkspaces = []
  try {
    const cached = JSON.parse(localStorage.getItem(workspaceCache) || '[]')
    if (Array.isArray(cached)) privateWorkspaces = cached.filter(id => typeof id === 'string' && id)
    lastSession = localStorage.getItem(lastConversation) || ''
  } catch {}

  const notify = () => { revision++; for (const fn of subs) fn() }
  const subscribe = fn => { subs.add(fn); return () => subs.delete(fn) }
  const call = async input => {
    const res = await scope.remote[SERVICE].request(input)
    if (!res?.ok || res.value?.error) throw Error(res?.value?.error?.message || res?.error?.message || '视频工作台暂时无法连接')
    return res.value
  }
  const refresh = () => refreshing ||= call({ op: 'native-index' }).then(next => {
    loaded = true
    if (JSON.stringify(next) !== JSON.stringify(index)) {
      index = next
      notify()
    }
  }).finally(() => { refreshing = null })
  const afterWrite = async () => { await refreshing?.catch(() => {}); await refresh() }

  const ownership = studioSessionOwnership({
    dock,
    panelInfo: ctx.layout.panelInfo,
    sessions: ctx.sessions.list,
    workspaces: ctx.workspaces.list,
    ownerName: panel,
    notify,
    read: async () => {
      const result = await call({ op: 'native-private-workspaces' })
      privateWorkspaces = result.ids
      try { localStorage.setItem(workspaceCache, JSON.stringify(result.ids)) } catch {}
      return result
    },
  })

  const sessionObject = sid => index.sessions[sid] || ownership.get(sid)
  const remember = sid => {
    lastSession = sid
    try { localStorage.setItem(lastConversation, sid) } catch {}
  }
  const activate = async (sid, current = () => true) => {
    if (!current()) return
    if (!sessionObject(sid)) await ownership.load()
    if (!current()) return
    archive = null
    await dock.open(sid)
    remember(sid)
  }
  const open = async (id, current = () => true) => {
    const result = await call({ op: 'native-open', id })
    if (!current()) return
    if (result.archive) { archive = result.object; notify(); ctx.layout.selectPanel(panel); return }
    await activate(result.sessionId, current)
  }
  const enter = request => { archive = null; target = request; entryRequest++; ctx.layout.selectPanel(panel); notify() }
  const home = () => { if (!visible()) enter(null) }
  const visible = () => ctx.layout.panelInfo.getSnapshot().activePanelId == null ? sessionObject(dock.mounted()) : null

  const openChat = async (row, current) => {
    if (row.virtual || row.legacy) return open(row.id, current)
    await call({ op: 'native-switch', id: row.id, sessionId: row.sessionId })
    await activate(row.sessionId, current)
  }

  const conversations = () => {
    if (!loaded) return ownership.rows()
    const rows = Object.entries(index.sessions).filter(([, object]) => !object.missing).map(([sessionId, object]) => ({
      sessionId,
      id: object.id,
      kind: object.kind,
      pipeline: object.pipeline,
      pipelineLabel: object.pipelineLabel,
      subTag: object.subTag,
      title: object.blank ? '新视频' : object.conversationTitle,
      activityAt: object.activityAt,
      blank: object.blank,
      archived: object.archived,
      source: object.source,
    }))
    const bound = new Set(rows.map(row => row.id))
    for (const object of index.objects) {
      if (object.kind === 'home' || bound.has(object.id)) continue
      const legacy = object.kind === 'archive'
      rows.push({
        sessionId: legacy ? object.id : 'artifact:' + object.id,
        id: object.id,
        kind: object.kind,
        pipeline: object.pipeline,
        pipelineLabel: object.pipelineLabel,
        subTag: object.subTag,
        title: object.title,
        activityAt: object.activityAt || Date.parse(object.updatedAt) || 0,
        archived: legacy,
        legacy,
        virtual: !legacy,
        source: object.source,
      })
    }
    return ownership.conversations(rows)
  }

  const resume = async (current = () => true) => {
    await ownership.load()
    const row = ownership.resumeRow(lastSession)
    if (row) {
      if (!current()) return
      try { await activate(row.sessionId, current); return } catch {}
    }
    if (current()) await open('home', current)
  }

  ctx.effect(() => registerRelatedStudio(panel, async (source, current) => {
    await ownership.load()
    const row = relatedConversation(ownership.rows(), source)
    if (!current()) return false
    if (row) {
      await activate(row.sessionId, current)
      return row.sessionId
    }
    await refresh()
    const related = relatedConversation(conversations(), source)
    if (!related || !current()) return false
    await openChat(related, current)
    return related.sessionId
  }))

  const sourceSession = source => {
    if (source?.kind !== 'dsh' || globalThis.__dshPluginWorkspaces?.has(source.id)) return ''
    const workspaces = ctx.workspaces.list?.getSnapshot()
    const members = workspaces?.items?.find(workspace => workspace.workspaceId === source.id)?.sessionIds || []
    const archived = new Set(workspaces?.archivedSessionIds)
    const sessions = ctx.sessions.list?.getSnapshot()?.byId || {}
    const available = members.filter(id => !index.sessions[id] && !archived.has(id) && sessions[id] && sessions[id].origin !== 'subagent')
    if (source.sessionId) return available.includes(source.sessionId) ? source.sessionId : ''
    return available.sort((left, right) => Number(sessions[right].updatedAt || 0) - Number(sessions[left].updatedAt || 0))[0] || ''
  }

  const sourceAction = source => {
    if (source?.kind === 'creator') {
      if (source.sessionId && typeof globalThis.__dshMediaDesk?.openConversation === 'function')
        return () => globalThis.__dshMediaDesk.openConversation(source.sessionId, undefined, { showChat: true })
      if (typeof globalThis.__dshMediaDeskOpen === 'function') return () => globalThis.__dshMediaDeskOpen(source.id, { showChat: true })
    }
    const sid = sourceSession(source)
    return sid ? () => dock.open(sid) : null
  }

  const config = {
    id: panel,
    name: '视频工作台',
    agentName: '剪辑 Agent',
    placeholder: '说说哪里要改，或者拖视频进来',
    accent: 'video',
    home,
    headOnly: true,
    conversations,
    loadingConversations: () => !loaded,
    openChat,
    onDirectoryChange: isOpen => isOpen ? refresh() : undefined,
    newChat: async () => {
      const current = visible()
      if (current?.blank) return dock.mounted()
      const { sessionId } = await call({ op: 'native-new', id: 'home' })
      await activate(sessionId)
      return sessionId
    },
    newObjectChat: async obj => {
      const targetId = obj?.id && obj.kind !== 'archive' ? obj.id : 'home'
      const { sessionId } = await call({ op: 'native-new', id: targetId })
      await activate(sessionId)
      return sessionId
    },
    archiveChat: async row => {
      const current = dock.mounted() === row.sessionId
      await call({ op: 'native-archive', id: row.id, sessionId: row.sessionId })
      await afterWrite()
      if (current) await resume()
    },
    restoreChat: async row => {
      await call({ op: 'native-restore', id: row.id, sessionId: row.sessionId })
      await afterWrite()
    },
    target: (show, sid) => {
      if (dock.mounted() !== sid) return null
      const o = index.sessions[sid]
      if (show.part === 'project')
        return o?.id !== show.id && index.objects.some(item => item.id === show.id) ? document.querySelector('.vw-boardui .b-sidebar') : null
      if (!o || ![o.draftId, o.id].includes(show.id) || ['shots', 'remake'].includes(show.part)) return null
      return resultTarget(document.querySelector('.vw-sheet'), show.part === 'film' ? 'player' : show.part)
    },
  }

  scope.effect(() => installSidebarMask(ctx, {
    name: panel,
    label: '自媒体工作台',
    workspaceId: () => [...privateWorkspaces, index.workspaceId, ...Object.values(index.sessions).map(o => o.privateWorkspace)],
    isOwned: ownership.owns,
    subscribe,
    refresh: ownership.load,
    loaded: () => ownership.loaded() || loaded,
  }))
  scope.effect(() => ctx.layout.panelInfo.subscribe(() => {
    if (ctx.layout.panelInfo.getSnapshot().activePanelId !== panel) archive = null
  }))
  scope.effect(() => ownership.watch())

  const suggest = async (text, preferredSid) => {
    const sid = preferredSid || dock.mounted()
    window.dispatchEvent(new CustomEvent('dsh:desk:note', { detail: { sessionId: sid } }))
    showWorkbenchView(sid, 'chat')
    await new Promise(requestAnimationFrame)
    return putInComposer(ctx, sid, text, { append: true, isCurrent: () => dock.mounted() === sid && Boolean(visible()) })
  }

  function Receipt({ props, toolName }) {
    return <WorkbenchReceipt config={config} props={props} toolNames={new Set([toolName])} />
  }

  function BoardSidebar({
    activeObject,
    sessionId,
    rows,
    rightTab,
    onSelectRightTab,
    onCollapse,
    onNewPipeline,
    onOpenChat,
    onArchive,
    onRestore,
    onSwitchStudio,
    onExitDsh,
    dark,
    onThemeChange,
    searchInputRef,
    busy,
  }) {
    const [query, setQuery] = useState('')
    const [newMenuOpen, setNewMenuOpen] = useState(false)
    const [showArchived, setShowArchived] = useState(false)
    const menuWrap = useRef(null)

    useEffect(() => {
      if (!newMenuOpen) return
      const onDown = event => {
        if (!menuWrap.current?.contains(event.target)) setNewMenuOpen(false)
      }
      const onKey = event => {
        if (event.key === 'Escape') setNewMenuOpen(false)
      }
      document.addEventListener('pointerdown', onDown)
      document.addEventListener('keydown', onKey)
      return () => {
        document.removeEventListener('pointerdown', onDown)
        document.removeEventListener('keydown', onKey)
      }
    }, [newMenuOpen])

    const term = query.trim().toLocaleLowerCase()
    const visibleRows = useMemo(() => {
      return rows.filter(row => {
        if (row.archived) return false
        if (row.blank && row.sessionId !== sessionId) return false
        if (!term) return true
        const pipe = PIPELINE_BY_ID[inferPipeline(row)]
        return [cleanTitle(row), row.subTag, row.pipelineLabel || pipe?.label, row.source?.title]
          .some(value => String(value || '').toLocaleLowerCase().includes(term))
      })
    }, [rows, sessionId, term])

    const archivedRows = useMemo(() => {
      return rows.filter(row => {
        if (!row.archived) return false
        if (!term) return true
        return [cleanTitle(row), row.source?.title].some(value => String(value || '').toLocaleLowerCase().includes(term))
      })
    }, [rows, term])

    const grouped = useMemo(() => {
      const buckets = new Map(PIPELINES.map(pipe => [pipe.id, []]))
      for (const row of visibleRows) {
        if (row.blank && row.id === 'home') continue
        const pipeId = inferPipeline(row)
        buckets.get(pipeId)?.push(row)
      }
      return PIPELINES.map(pipe => ({ pipe, items: buckets.get(pipe.id) || [] })).filter(group => group.items.length > 0)
    }, [visibleRows])

    const kbdLabel = isMacPlatform() ? '⌘K' : 'Ctrl K'

    return (
      <aside className="b-sidebar" aria-label="视频工作台侧栏">
        <div className="side-top" ref={menuWrap}>
          <div className="win-row" data-window-drag="true">
            <button type="button" className="b-icon-btn" title="收起侧栏" aria-label="收起侧栏" onClick={onCollapse}>
              <BIcon name="panel" size={18} />
            </button>
          </div>

          <div className="b-seg wb" role="tablist" aria-label="工作台切换">
            {STUDIOS.map(studio => {
              const on = studio.id === panel
              return (
                <button
                  key={studio.id}
                  type="button"
                  role="tab"
                  className={on ? 'is-on' : ''}
                  aria-selected={on}
                  disabled={busy}
                  onClick={() => { if (!on) onSwitchStudio(studio.id) }}
                >
                  {studio.label}
                </button>
              )
            })}
          </div>

          <label className="b-search">
            <BIcon name="search" size={16} className="sm" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              placeholder="搜索视频"
              aria-label="搜索视频"
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  if (query) setQuery('')
                  else event.currentTarget.blur()
                }
              }}
            />
            {query
              ? <button type="button" className="vw-search-clear" aria-label="清空搜索" onClick={() => setQuery('')}><BIcon name="x" size={14} className="xs" /></button>
              : <span className="b-kbd" aria-hidden="true">{kbdLabel}</span>}
          </label>

          <nav className="b-nav" aria-label="快捷入口">
            <button
              type="button"
              className="b-nav-item"
              aria-haspopup="menu"
              aria-expanded={newMenuOpen}
              disabled={busy}
              onClick={() => setNewMenuOpen(openNow => !openNow)}
            >
              <BIcon name="plus" size={18} />
              <span>新视频</span>
            </button>
            <button
              type="button"
              className={`b-nav-item${rightTab === 'styles' ? ' is-active' : ''}`}
              aria-current={rightTab === 'styles' ? 'page' : undefined}
              onClick={() => onSelectRightTab('styles')}
            >
              <BIcon name="palette" size={18} />
              <span>画风库</span>
            </button>
          </nav>

          {newMenuOpen && (
            <div className="pop" role="menu" style={{ top: '164px' }} aria-label="选择视频管线">
              {PIPELINES.map(pipe => (
                <button
                  key={pipe.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setNewMenuOpen(false)
                    onNewPipeline(pipe)
                  }}
                >
                  <BIcon name={pipe.icon} size={18} />
                  <span>{pipe.label}</span>
                </button>
              ))}
            </div>
          )}

          <div className="b-section-label">
            <span>视频</span>
            {visibleRows.filter(row => !(row.blank && row.id === 'home')).length > 0 && (
              <span className="num">{visibleRows.filter(row => !(row.blank && row.id === 'home')).length}</span>
            )}
          </div>

          <div className="side-tree-wrap scroll">
            {grouped.length > 0 ? (
              <div className="tree">
                {grouped.map(({ pipe, items }) => (
                  <React.Fragment key={pipe.id}>
                    <div className="folder">
                      <BIcon name={pipe.icon} size={14} className="xs" />
                      <span>{pipe.label}</span>
                    </div>
                    {items.map((row, idx) => {
                      const isCurrent = row.sessionId === sessionId || (activeObject?.id && row.id === activeObject.id && row.virtual)
                      const isLast = idx === items.length - 1
                      const tag = row.subTag || (row.kind === 'clip' ? '口播' : '')
                      return (
                        <div key={row.sessionId} className={`b-thread-row${isLast ? ' last' : ''}`}>
                          <button
                            type="button"
                            className={`b-thread${isCurrent ? ' is-active' : ''}`}
                            aria-current={isCurrent ? 'page' : undefined}
                            disabled={busy}
                            title={cleanTitle(row)}
                            onClick={() => onOpenChat(row)}
                          >
                            <span className="label">{cleanTitle(row)}</span>
                            {tag && <span className="b-time">{tag}</span>}
                          </button>
                          {!row.legacy && !row.virtual && (
                            <button
                              type="button"
                              className="b-thread-act"
                              title="归档"
                              aria-label={`归档 ${cleanTitle(row)}`}
                              disabled={busy}
                              onClick={event => {
                                event.stopPropagation()
                                onArchive(row)
                              }}
                            >
                              <BIcon name="archive" size={14} className="xs" />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </React.Fragment>
                ))}
              </div>
            ) : (
              <p className="side-empty">
                {!loaded ? '正在读取视频列表…' : term ? '没有匹配的视频' : '拖入视频或点上方「新视频」开始'}
              </p>
            )}

            {archivedRows.length > 0 && (
              <div>
                <button
                  type="button"
                  className="side-archive-toggle"
                  aria-expanded={showArchived || Boolean(term)}
                  onClick={() => setShowArchived(value => !value)}
                >
                  <BIcon name="archive" size={14} className="xs" />
                  <span>已归档</span>
                  <span className="num">{archivedRows.length}</span>
                  <BIcon name={showArchived || term ? 'chev-d' : 'chev-r'} size={14} className="xs" style={{ marginLeft: 'auto' }} />
                </button>
                {(showArchived || Boolean(term)) && (
                  <div className="tree">
                    {archivedRows.map((row, idx) => (
                      <div key={row.sessionId} className={`b-thread-row${idx === archivedRows.length - 1 ? ' last' : ''}`}>
                        <button
                          type="button"
                          className="b-thread"
                          disabled={busy || (!row.legacy && row.archived)}
                          title={cleanTitle(row)}
                          onClick={() => { if (row.legacy) onOpenChat(row) }}
                        >
                          <span className="label">{cleanTitle(row)}</span>
                          <span className="b-time">{row.legacy ? '只读' : '归档'}</span>
                        </button>
                        {!row.legacy && !row.virtual && (
                          <button
                            type="button"
                            className="b-thread-act"
                            title="恢复"
                            aria-label={`恢复 ${cleanTitle(row)}`}
                            disabled={busy}
                            onClick={event => {
                              event.stopPropagation()
                              onRestore(row)
                            }}
                          >
                            <BIcon name="undo" size={14} className="xs" />
                          </button>
                        )}
                      </div>
                    ))}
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
              if (!openMediaProvidersSettings()) onExitDsh?.()
            }}
          >
            <BIcon name="key" size={16} className="sm" />
            <span>模型与密钥</span>
            <BIcon name="external" size={14} className="xs side-global-ext" />
          </button>
        </div>

        <div className="side-foot">
          <div className="b-theme-toggle" role="group" aria-label="明暗主题">
            <button
              type="button"
              className={!dark ? 'is-on' : ''}
              aria-label="亮色模式"
              aria-pressed={!dark}
              title="亮色模式"
              onClick={() => onThemeChange(false)}
            >
              <BIcon name="sun" size={16} className="sm" />
            </button>
            <button
              type="button"
              className={dark ? 'is-on' : ''}
              aria-label="暗色模式"
              aria-pressed={dark}
              title="暗色模式"
              onClick={() => onThemeChange(true)}
            >
              <BIcon name="moon" size={16} className="sm" />
            </button>
          </div>
          <button type="button" className="side-exit-btn" title="返回 DSH" onClick={onExitDsh}>
            <BIcon name="external" size={14} className="xs" />
            <span>返回 DSH</span>
          </button>
        </div>
      </aside>
    )
  }

  function Frame({ children, hero }) {
    const frame = useRef(null)
    const searchInputRef = useRef(null)
    const moreWrapRef = useRef(null)
    const sid = useSyncExternalStore(dock.subscribe, dock.mounted)
    useSyncExternalStore(subscribe, () => revision)
    const [session, setSession] = useState('')
    const [heroHost, setHero] = useState(null)
    const [viewState, setViewState] = useState(null)
    const [planAnchor, setPlanAnchor] = useState(null)
    const [dark, setTheme] = useBoardTheme()
    const [sideCollapsed, setSideCollapsed] = useState(false)
    const [rightTab, setRightTab] = useState('review')
    const [rpExpanded, setRpExpanded] = useState(false)
    const [narrow, setNarrow] = useState(false)
    const [narrowPane, setNarrowPane] = useState('chat')
    const [moreOpen, setMoreOpen] = useState(false)
    const [navBusy, setNavBusy] = useState(false)
    const [navError, setNavError] = useState('')

    useLayoutEffect(() => observeFrameSession(frame.current, setSession), [sid, hero])
    const object = Boolean(sid) && session === sid && sessionObject(sid)
    const active = object?.id
    const shownState = active && viewState?.id === active && viewState?.sessionId === sid ? viewState : null
    const result = shownState?.result
    const err = shownState?.error
    const draftId = object?.draftId

    useBoardShellTakeover(Boolean(active), 'video', frame, sid)
    useLayoutEffect(() => { if (active) ensureVideoStyle() }, [active])

    // 激活时立即拉取完整视频树与管线元数据
    useEffect(() => {
      if (!active) return
      refresh().catch(() => {})
    }, [active, sid])

    // 响应容器宽度（兼容 DSH 窄面板）
    useLayoutEffect(() => {
      if (!active || !frame.current) return
      const host = frame.current.parentElement || frame.current
      const measure = entries => {
        const width = entries?.[0]?.contentRect?.width ?? host.clientWidth
        setNarrow(width > 0 && width < 920)
      }
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(measure)
        ro.observe(host)
        return () => ro.disconnect()
      }
      measure()
    }, [active])

    // ⌘K 聚焦侧栏搜索
    useEffect(() => {
      if (!active) return
      const onKey = event => {
        if (event.key?.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing) return
        if (event.target?.closest?.('[role="dialog"],[aria-modal="true"]')) return
        event.preventDefault()
        event.stopImmediatePropagation()
        setSideCollapsed(false)
        requestAnimationFrame(() => searchInputRef.current?.focus())
      }
      document.addEventListener('keydown', onKey, true)
      return () => document.removeEventListener('keydown', onKey, true)
    }, [active])

    // 关闭更多菜单
    useEffect(() => {
      if (!moreOpen) return
      const onDown = event => { if (!moreWrapRef.current?.contains(event.target)) setMoreOpen(false) }
      document.addEventListener('pointerdown', onDown)
      return () => document.removeEventListener('pointerdown', onDown)
    }, [moreOpen])

    useEffect(() => { setMoreOpen(false); setNavError('') }, [sid, active])

    useLayoutEffect(() => {
      if (!active || !frame.current || object.kind === 'clip' || object.kind === 'home') { setPlanAnchor(null); return }
      const root = frame.current
      const find = () => setPlanAnchor([...root.querySelectorAll('[data-vw-plan-anchor]')].findLast(node =>
        node.dataset.vwPlanAnchor === active || node.dataset.vwPlanAnchor === draftId) || null)
      return watchPresence(root, '[data-vw-plan-anchor]', find)
    }, [sid, active, draftId, object?.kind])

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
      const current = reader.current
      if (!current || current.id !== active || current.sessionId !== sid) return
      if (fresh && current.pending) await current.pending.catch(() => {})
      if (reader.current !== current) return
      current.pending ||= call({ op: 'native-result', id: active, sessionId: sid }).then(nextResult => {
        if (reader.current !== current) return
        const signature = JSON.stringify(nextResult)
        if (current.signature !== signature) {
          current.signature = signature
          current.busy = nextResult.phase === 'processing' || nextResult.environmentPending
          setViewState({ id: active, sessionId: sid, result: nextResult })
        }
      }, error => {
        current.signature = undefined
        if (reader.current === current) setViewState(previous => ({
          id: active,
          sessionId: sid,
          result: previous?.id === active && previous?.sessionId === sid ? previous.result : null,
          error: error.message,
        }))
        throw error
      }).finally(() => { current.pending = null })
      return current.pending
    }

    useEffect(() => {
      if (!active) return
      const current = { id: active, sessionId: sid, pending: null }
      reader.current = current
      const stopReading = watchStudioResult({ sessions: ctx.sessions, sessionId: sid, read: update, isBusy: () => current.busy })
      const notice = watchNotices(frame.current, ctx.sessions.binding(sid)?.eventSource)
      const receipts = watchWorkbenchReceipts(scope, ctx.sessions, sid, Receipt)
      const answers = watchWorkbenchAnswers(frame.current, ctx.sessions, sid)
      const labels = watchWorkbenchAgentLabels(frame.current, config.agentName)
      const onWorkbenchView = e => {
        if (e.detail?.sessionId !== sid) return
        if (e.detail.view === 'chat') {
          setRpExpanded(false)
          setNarrowPane('chat')
          selectNativeChat(frame.current)
        } else if (e.detail.view === 'results') {
          setNarrowPane('result')
        }
      }
      const jump = e => {
        if (e.detail.sessionId !== sid) return
        const part = e.detail.show?.part
        if (part === 'project') {
          if (index.objects.some(item => item.id === e.detail.show.id)) {
            open(e.detail.show.id).catch(error => setViewState({ id: active, sessionId: sid, error: error.message }))
          }
          return
        }
        setNarrowPane('result')
        if (part === 'sentences') setRightTab('lines')
        else if (part === 'style') setRightTab('styles')
        else if (part === 'assets') setRightTab('assets')
        else if (part === 'qa') setRightTab('qa')
        else setRightTab('review')
        requestAnimationFrame(() => {
          if (config.target(e.detail.show, sid)) {
            revealResult(frame.current?.querySelector('.vw-sheet'), part === 'film' ? 'player' : part)
          }
        })
      }
      window.addEventListener(WORKBENCH_VIEW, onWorkbenchView)
      window.addEventListener(SHOW_RECEIPT, jump)
      return () => {
        reader.current = null
        stopReading()
        notice?.()
        receipts?.()
        answers?.()
        labels?.()
        window.removeEventListener(SHOW_RECEIPT, jump)
        window.removeEventListener(WORKBENCH_VIEW, onWorkbenchView)
      }
    }, [sid, active])

    const runNav = async fn => {
      if (navBusy) return
      setNavBusy(true)
      setNavError('')
      try { await fn() } catch (e) { setNavError(e?.message || '操作未完成，请重试。') }
      finally { setNavBusy(false) }
    }

    const rows = active ? conversations() : []
    const currentRow = rows.find(row => row.sessionId === sid)
    const pipeId = object ? inferPipeline(object) : 'footage'
    const pipeInfo = PIPELINE_BY_ID[pipeId] || PIPELINES[0]
    const pipeLabel = object?.kind === 'home' ? '视频工作台' : (object?.pipelineLabel || pipeInfo.label)
    const pipeIcon = object?.kind === 'home' ? 'video' : pipeInfo.icon
    const onSource = object ? sourceAction(object.source) : null

    const handleNewPipeline = pipe => runNav(async () => {
      setRpExpanded(false)
      setNarrowPane('chat')
      const targetSid = object?.blank ? sid : await config.newChat()
      if (pipe.id === 'animation') setRightTab('styles')
      else setRightTab('review')
      // 等待新会话输入框挂载再回填引导词
      await new Promise(resolve => setTimeout(resolve, 60))
      await suggest(pipe.prompt, targetSid).catch(() => {})
    })

    const handleSwitchStudio = studioId => runNav(() => switchRelatedStudio(
      studioId,
      currentRow?.source || object?.source,
      id => ctx.layout.selectPanel(id),
      { panel, sessionId: sid, active: () => Boolean(frame.current?.isConnected && frame.current.hasAttribute('data-vw-boardui-active')) },
    ))

    const handleSelectRightTab = tab => {
      setRightTab(tab)
      if (narrow) setNarrowPane('result')
    }

    const anchor = active && planAnchor && [active, draftId].includes(planAnchor.dataset.vwPlanAnchor) &&
      frame.current?.contains(planAnchor) ? planAnchor : null
    const planCard = active && (anchor || result?.review)
      ? <VideoShotReview key={sid + ':' + active} review={result?.review} suggest={suggest} />
      : null

    const shellClasses = [
      'vw-frame',
      active && 'dsh-boardui',
      active && 'vw-boardui',
      active && dark && 'dark',
      active && sideCollapsed && 'is-side-collapsed',
      active && rpExpanded && 'is-rp-expanded',
      active && narrow && 'is-narrow',
    ].filter(Boolean).join(' ')

    return (
      <div
        ref={frame}
        className={shellClasses}
        style={!active ? { display: 'contents' } : undefined}
        data-boardui-active={active ? 'video' : undefined}
        data-theme={active ? (dark ? 'dark' : 'light') : undefined}
        data-vw-boardui-active={active ? '' : undefined}
        data-wb-shell={active ? '' : undefined}
        data-wb-accent={active ? 'video' : undefined}
        data-vw-hero={active && hero ? '' : undefined}
        data-narrow-pane={active && narrow ? narrowPane : undefined}
      >
        {active && (
          <BoardSidebar
            activeObject={object}
            sessionId={sid}
            rows={rows}
            rightTab={rightTab}
            onSelectRightTab={handleSelectRightTab}
            onCollapse={() => setSideCollapsed(true)}
            onNewPipeline={handleNewPipeline}
            onOpenChat={row => runNav(async () => {
              setRpExpanded(false)
              if (row.sessionId === sid) { setNarrowPane('chat'); return }
              await openChat(row)
            })}
            onArchive={row => runNav(() => config.archiveChat(row))}
            onRestore={row => runNav(() => config.restoreChat(row))}
            onSwitchStudio={handleSwitchStudio}
            onExitDsh={() => ctx.layout.selectPanel('plugins')}
            dark={dark}
            onThemeChange={setTheme}
            searchInputRef={searchInputRef}
            busy={navBusy}
          />
        )}

        <main className={active ? 'b-panel vw-b-chat' : 'vw-chat-pass'} style={!active ? { display: 'contents' } : undefined} aria-label={active ? '视频工作台对话' : undefined}>
          {active && (
            <header className="b-panel-head">
              {(sideCollapsed || narrow) && (
                <button
                  type="button"
                  className="b-icon-btn"
                  title="展开侧栏"
                  aria-label="展开侧栏"
                  onClick={() => setSideCollapsed(v => !v)}
                >
                  <BIcon name="panel" size={18} />
                </button>
              )}
              <div className="b-crumb">
                <BIcon name={pipeIcon} size={16} className="sm" />
                <span>{pipeLabel}</span>
                <BIcon name="chev-r" size={14} className="xs" />
                <b>{cleanTitle(object)}</b>
              </div>
              <span className="grow" />
              {narrow && (
                <div className="b-seg vw-narrow-switch" role="tablist" aria-label="视图切换">
                  <button type="button" role="tab" className={narrowPane === 'chat' ? 'is-on' : ''} onClick={() => setNarrowPane('chat')}>对话</button>
                  <button type="button" role="tab" className={narrowPane === 'result' ? 'is-on' : ''} onClick={() => setNarrowPane('result')}>成果</button>
                </div>
              )}
              {onSource && (
                <button
                  type="button"
                  className="vw-b-source-btn"
                  title={`回到来源：${object?.source?.title || '原对话'}`}
                  disabled={navBusy}
                  onClick={() => runNav(onSource)}
                >
                  <BIcon name="external" size={14} className="xs" />
                  <span>{object?.source?.title || '来源对话'}</span>
                </button>
              )}
              <button
                type="button"
                className="b-icon-btn"
                title="在这条视频开新对话"
                aria-label="在这条视频开新对话"
                disabled={navBusy}
                onClick={() => runNav(() => config.newObjectChat(object))}
              >
                <BIcon name="plus" size={18} />
              </button>
              <div className="vw-b-more-wrap" ref={moreWrapRef}>
                <button
                  type="button"
                  className="b-icon-btn"
                  title="更多"
                  aria-label="更多"
                  aria-haspopup="menu"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen(v => !v)}
                >
                  <BIcon name="more" size={18} />
                </button>
                {moreOpen && (
                  <div className="pop" role="menu">
                    <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setRpExpanded(v => !v) }}>
                      <BIcon name={rpExpanded ? 'shrink' : 'expand'} size={16} className="sm" />
                      <span>{rpExpanded ? '还原三栏视图' : '放大右侧成果'}</span>
                    </button>
                    {currentRow && !currentRow.legacy && !currentRow.virtual && (
                      <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); runNav(() => config.archiveChat(currentRow)) }}>
                        <BIcon name="archive" size={16} className="sm" />
                        <span>归档当前对话</span>
                      </button>
                    )}
                    <div className="pop-sep" />
                    <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); ctx.layout.selectPanel('plugins') }}>
                      <BIcon name="external" size={16} className="sm" />
                      <span>返回 DSH</span>
                    </button>
                  </div>
                )}
              </div>
            </header>
          )}

          {active && navError && (
            <div style={{ padding: '0 16px 8px' }}>
              <div className="b-notice err" role="alert">
                <BIcon name="alert" size={16} className="sm" />
                <span>{navError}</span>
              </div>
            </div>
          )}

          <div className={active ? 'vw-b-chat-body' : 'vw-chat-pass'} style={!active ? { display: 'contents' } : undefined}>
            <div className="vw-chat" style={!active ? { display: 'contents' } : undefined}>
              {children}
              {planCard && (anchor ? createPortal(planCard, anchor) : <div className="vw-plan-fallback">{planCard}</div>)}
              {heroHost && active && createPortal(
                <BoardWelcome onPickPipeline={handleNewPipeline} suggest={suggest} />,
                heroHost,
              )}
            </div>
          </div>

          {active && <AgentProgressCard result={result} />}
        </main>

        {active && (
          <aside className="rp" data-tab={rightTab} aria-label="视频成果">
            {err && (
              <div className="b-notice err" role="alert">
                <BIcon name="alert" size={16} className="sm" />
                <span>{err}</span>
                <button type="button" className="b-notice-action" onClick={() => update(true).catch(() => {})}>重试</button>
              </div>
            )}
            {result ? (
              <VideoResult
                key={sid + ':' + active}
                object={object}
                sessionId={sid}
                result={result}
                call={call}
                refresh={() => update(true)}
                suggest={suggest}
                activeTab={rightTab}
                onTabChange={handleSelectRightTab}
                expanded={rpExpanded}
                onToggleExpand={() => setRpExpanded(v => !v)}
                narrow={narrow}
                onShowChat={() => setNarrowPane('chat')}
              />
            ) : !err && (
              <div className="card" role="status">
                <div className="card-head">
                  <span className="b-spinner" aria-hidden="true" />
                  <span>正在读取视频成果…</span>
                </div>
              </div>
            )}
          </aside>
        )}

        {active && <WorkbenchComposer config={config} frame={frame} />}
      </div>
    )
  }

  function Entry() {
    useSyncExternalStore(subscribe, () => revision)
    const [attempt, retry] = useState(0)
    const [dark, setDark] = useBoardTheme()
    const old = archive
    const [log, setLog] = useState([])
    const [err, setErr] = useState('')
    useBoardShellTakeover(true, 'video')
    useLayoutEffect(() => { ensureVideoStyle() }, [])
    useEffect(() => {
      let live = true
      const current = () => live && ctx.layout.panelInfo.getSnapshot().activePanelId === panel
      setErr('')
      async function show() {
        if (old) {
          const r = await call({ op: 'native-result', id: old.id })
          if (live) setLog(r.archive || [])
          return
        }
        const next = target
        target = null
        if (!next) return resume(current)
        await ownership.load()
        if (!current()) return
        const candidate = next.sessionId && ownership.rows().find(row => row.sessionId === next.sessionId)
        if (candidate && !candidate.archived && (candidate.path === next.project || candidate.id === 'clip:' + next.project)) {
          return activate(next.sessionId, current)
        }
        await refresh()
        if (!current()) return
        const o = index.objects.find(v => v.path === next.project || v.id === 'clip:' + next.project)
        if (next?.sessionId) {
          const session = index.sessions[next.sessionId]
          if (!o || session?.id !== o.id || session.missing || session.archived) {
            throw Error('这段视频工作台对话已归档或暂时无法打开。')
          }
          await activate(next.sessionId, current)
        } else if (o) {
          await open(o.id, current)
        } else {
          await resume(current)
        }
      }
      show().catch(e => { if (live) setErr(e.message) })
      return () => { live = false }
    }, [old, entryRequest, attempt])

    if (err) {
      return (
        <div
          className={`dsh-boardui vw-boardui${dark ? ' dark' : ''}`}
          data-boardui-active="video"
          data-theme={dark ? 'dark' : 'light'}
          data-vw-boardui-active=""
        >
          <div className="b-panel vw-b-chat" style={{ marginLeft: 0, padding: 24, justifyContent: 'center', alignItems: 'center' }}>
            <div className="b-notice err" role="alert" style={{ maxWidth: 460 }}>
              <BIcon name="alert" size={18} />
              <span>{err}</span>
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button type="button" className="b-btn sm primary" onClick={() => retry(n => n + 1)}>重试</button>
              <button type="button" className="b-btn sm secondary" onClick={() => ctx.layout.selectPanel('media-desk')}>回自媒体工作台</button>
            </div>
          </div>
        </div>
      )
    }
    if (!old) {
      return (
        <div
          className={`dsh-boardui vw-boardui${dark ? ' dark' : ''}`}
          data-boardui-active="video"
          data-theme={dark ? 'dark' : 'light'}
          data-vw-boardui-active=""
        >
          <div className="b-panel vw-b-chat" style={{ marginLeft: 0, justifyContent: 'center', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }} role="status">
              <span className="b-spinner" aria-hidden="true" />
              <span>正在打开视频工作台…</span>
            </div>
          </div>
        </div>
      )
    }
    return (
      <div
        className={`dsh-boardui vw-boardui${dark ? ' dark' : ''}`}
        data-boardui-active="video"
        data-theme={dark ? 'dark' : 'light'}
        data-vw-boardui-active=""
      >
        <main className="b-panel vw-b-chat" style={{ marginLeft: 0 }}>
          <header className="b-panel-head">
            <button type="button" className="b-btn sm secondary" onClick={home}>
              <BIcon name="chev-l" size={16} className="sm" />
              <span>返回视频工作台</span>
            </button>
            <div className="b-crumb">
              <b>{old.title}</b>
              <span className="b-status neutral">旧版对话只读</span>
            </div>
            <span className="grow" />
            <div className="b-theme-toggle" role="group" aria-label="明暗主题">
              <button type="button" className={!dark ? 'is-on' : ''} aria-label="亮色模式" aria-pressed={!dark} title="亮色模式" onClick={() => setDark(false)}><BIcon name="sun" size={16} className="sm" /></button>
              <button type="button" className={dark ? 'is-on' : ''} aria-label="暗色模式" aria-pressed={dark} title="暗色模式" onClick={() => setDark(true)}><BIcon name="moon" size={16} className="sm" /></button>
            </div>
          </header>
          <section className="vw-b-archive">
            {log.map((m, i) => (
              <article key={i} className={`vw-b-archive-msg${m.role === 'user' ? ' is-user' : ''}`}>
                <strong>{m.role === 'user' ? '你' : '剪辑 Agent'}</strong>
                <div>{m.text}</div>
              </article>
            ))}
            {log.length === 0 && <p className="vw-muted">这条历史对话没有文字记录。</p>}
          </section>
        </main>
      </div>
    )
  }

  globalThis.__dshVideoWorkbench = { version: 2, open: enter, handoff: t => { enter(t); return true } }
  scope.effect(() => () => { delete globalThis.__dshVideoWorkbench })
  scope.slots.inject('conversation.hero.frame', () => scope.slots.register({ name: 'conversation.hero.frame', id: 'video-workbench:frame' }, Frame))
  scope.slots.inject('main', () => scope.slots.register({ name: 'main', key: panel }, Entry))
}

apply.inject = inject
export default apply
