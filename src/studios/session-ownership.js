/** Native bindings identify the current studio without reading the DSH conversation journals. */
export function studioSessionOwnership({ read, notify, dock, panelInfo, sessions, workspaces, ownerName = '' }) {
  let snapshot, pending
  const load = () => pending ||= Promise.resolve().then(read).then(next => {
    if (JSON.stringify(snapshot) !== JSON.stringify(next)) { snapshot = next; notify() }
  }).finally(() => { pending = undefined })
  const bindings = () => snapshot?.bindings || {}
  const get = sid => bindings()[sid]
  const rows = () => {
    const byId = sessions?.getSnapshot?.()?.byId || {}
    const ws = workspaces?.getSnapshot?.()
    const archived = new Set(ws?.phase === 'ready' ? ws.archivedSessionIds : [...(snapshot?.archived || []), ...(ws?.archivedSessionIds || [])])
    return Object.entries(bindings()).map(([sessionId, item]) => {
      const meta = byId[sessionId]
      return { ...item, sessionId, title: meta?.displayTitle || meta?.title || item.title, activityAt: Number(meta?.updatedAt) || Date.parse(meta?.updatedAt) || Number(item.past) || 0,
        blank: meta?.blank === true && item.kind === 'home', archived: archived.has(sessionId) }
    }).sort((a, b) => b.activityAt - a.activityAt)
  }
  const resumeRow = last => {
    const available = rows().filter(row => !row.archived && !row.missing)
    return available.find(row => row.sessionId === last) || available.find(row => !row.blank) || available[0]
  }
  const conversations = details => {
    const current = new Map(rows().map(row => [row.sessionId, row]))
    for (const row of details) {
      const native = current.get(row.sessionId)
      current.set(row.sessionId, native ? { ...native, ...row, archived: native.archived,
        activityAt: Math.max(native.activityAt, row.activityAt || 0) } : row)
    }
    return [...current.values()].sort((a, b) => b.activityAt - a.activityAt)
  }
  function watch() {
    let previous = Symbol(), active = true
    const sync = () => {
      const sid = panelInfo.getSnapshot().activePanelId == null ? dock.mounted() : null
      if (previous === sid) return
      previous = sid
      if (!snapshot || (sid && !get(sid))) {
        if (snapshot && sid && ownerName) {
          const hidden = globalThis.__dshPluginWorkspaces
          const ws = workspaces?.getSnapshot?.()?.items?.find(item => item.sessionIds?.includes(sid))
          const wsOwner = ws && hidden?.get?.(ws.workspaceId)
          if (wsOwner && wsOwner !== ownerName) return
        }
        const busy = pending
        load().then(() => { if (busy && active && sid && dock.mounted() === sid && !get(sid)) return load() }).catch(() => {})
      }
    }
    const offDock = dock.subscribe(sync), offPanel = panelInfo.subscribe(sync)
    const offSessions = sessions?.subscribe?.(() => { if (get(dock.mounted())) notify() })
    const retry = setInterval(() => { if (!snapshot && !document.hidden) load().catch(() => {}) }, 2400)
    sync()
    return () => { active = false; clearInterval(retry); offDock(); offPanel(); offSessions?.() }
  }
  return { owns: sid => Boolean(get(sid)), get, rows, resumeRow, conversations, load, watch, workspaceIds: () => snapshot?.ids || [], loaded: () => Boolean(snapshot) }
}
