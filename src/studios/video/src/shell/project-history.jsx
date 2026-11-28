// 多个插件共享，原样复制。
import React, { useId, useLayoutEffect, useRef, useState } from 'react'

function HistoryIcon() {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" /><path d="M8 4v12" />
  </svg>
}

function ConversationHistory({ config, expanded, onToggle, onNavigate, sessionId }) {
  const contents = useId()
  const toggle = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rows = expanded ? (config.conversations?.() || []) : []
  const chats = rows.filter(row => !row.archived && (!row.blank || row.sessionId === sessionId))
  const archived = rows.filter(row => row.archived)

  const run = async (action, navigate) => {
    setBusy(true)
    setError('')
    try {
      await action()
      if (navigate) onNavigate()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法打开对话，请重试。')
    } finally {
      setBusy(false)
    }
  }

  const title = row => String(row.title || '空白对话').replace(/^当前\s*·\s*/, '')
  const openButton = row => {
    const current = row.sessionId === sessionId
    return <button type="button" disabled={busy} aria-current={current || undefined} title={title(row)}
      onClick={() => current ? onNavigate() : run(() => config.openChat(row), true)}>
      <span>{title(row)}</span>
    </button>
  }

  return <aside className="wb-project-history" data-expanded={expanded || undefined} aria-label="对话"
    onKeyDown={event => {
      if (event.key !== 'Escape' || !expanded) return
      event.stopPropagation()
      onToggle()
      toggle.current?.focus()
    }}>
    <div className="wb-project-history__header">
      <button type="button" className="wb-project-history__toggle" ref={toggle} aria-controls={contents}
        aria-expanded={expanded} aria-label={expanded ? '收起对话列表' : '展开对话列表'} onClick={onToggle}>
        <HistoryIcon />
      </button>
      {expanded && <strong>对话</strong>}
    </div>
    <div className="wb-project-history__content" id={contents} hidden={!expanded} aria-busy={busy || undefined}>
      {config.newChat && <button type="button" className="wb-project-history__new" disabled={busy} onClick={() => run(config.newChat, true)}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M8 3v10M3 8h10" /></svg>
        新对话
      </button>}
      {error && <p role="alert">{error}</p>}
      {expanded && config.loadingConversations?.() && !rows.length && <p role="status">正在读取对话…</p>}
      {chats.length > 0 && <ul>
        {chats.map(row => <li key={row.sessionId} className="wb-project-history__chat">
          {openButton(row)}
          {config.archiveChat && !row.legacy && !row.virtual &&
            <button type="button" className="wb-project-history__action" disabled={busy} aria-label={'归档：' + title(row)}
              title="归档" onClick={() => run(() => config.archiveChat(row), row.sessionId === sessionId)}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 6h10v7H3zM2 3h12v3H2zM8 8v3m-1.5-1.5L8 11l1.5-1.5" />
              </svg>
            </button>}
        </li>)}
      </ul>}
      {archived.length > 0 && <details className="wb-project-history__archive">
        <summary>已归档</summary>
        <ul>{archived.map(row => <li key={row.sessionId} className="wb-project-history__chat">
          {row.legacy ? openButton(row) : <div className="wb-project-history__archived-label" title={title(row)}><span>{title(row)}</span></div>}
          {config.restoreChat && !row.legacy && <button type="button" className="wb-project-history__action" disabled={busy}
            aria-label={'恢复：' + title(row)} onClick={() => run(() => config.restoreChat(row), false)}>恢复</button>}
        </li>)}</ul>
      </details>}
    </div>
  </aside>
}

export function WorkbenchProjectLayout({ config, object, sessionId, children }) {
  const layout = useRef(null)
  const preference = config.id + ':project-history'
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(preference) === 'closed' } catch { return false }
  })
  const [compact, setCompact] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const active = Boolean(object)

  useLayoutEffect(() => {
    if (!active) return
    const node = layout.current
    const sync = () => setCompact(node.clientWidth < 860)
    sync()
    const resize = new ResizeObserver(sync)
    resize.observe(node)
    return () => resize.disconnect()
  }, [active])

  const toggle = () => {
    if (compact) {
      setDrawerOpen(!drawerOpen)
      return
    }
    setCollapsed(!collapsed)
    try { localStorage.setItem(preference, collapsed ? 'open' : 'closed') } catch {}
  }

  return <div ref={layout} className="wb-project-layout" data-history-active={active || undefined}
    data-history-compact={active && compact || undefined} data-wb-accent={active ? config.accent : undefined}>
    {active && <ConversationHistory config={config} sessionId={sessionId} expanded={compact ? drawerOpen : !collapsed}
      onToggle={toggle} onNavigate={() => setDrawerOpen(false)} />}
    {children}
  </div>
}
