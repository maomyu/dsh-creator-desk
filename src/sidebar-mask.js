/**
 * 始终在工作台（插件规划/39d）：a plugin's conversations are DSH sessions in a workspace folder of
 * the plugin's own, but they must never read as "a project conversation". While one of them is in
 * the main column:
 *
 *   - the plugin's entry in the left sidebar (自媒体工作台, 爆款雷达…) stays highlighted, the way it
 *     is while its page is open;
 *   - the plugin's workspace and its sessions are left out of 工作区 (a session of the user's own
 *     that ended up in that folder stays listed, with the folder);
 *   - DSH's 「新会话」 never starts a session in the plugin's folder: it goes to the user's most
 *     recent project instead.
 *
 * Only DSH's public services are used (sessions, workspaces, layout, uiWorkspace); the sidebar is
 * matched by its stable attributes (data-row-key, aria-label), not by class hashes.
 *
 * Shared between plugins: copy this file as is (dsh-creator-desk, dsh-viral-radar, …).
 */

const HIDDEN = (globalThis.__dshPluginWorkspaces ??= new Map()) // workspaceId → plugin name
const HIGHLIGHT_BY_HEAD = (globalThis.__dshSidebarHighlightByHead ??= new WeakMap())

function getHighlightHub(head) {
  let hub = HIGHLIGHT_BY_HEAD.get(head)
  if (hub) return hub
  const style = document.createElement('style')
  style.id = 'dsh-workbench-sidebar-highlight'
  head.append(style)
  hub = {
    style,
    refs: 0,
    activeByLabel: new Map(), // label -> Set<token>
    text: '',
    queued: false,
    flush() {
      hub.queued = false
      const rules = []
      for (const [label, owners] of hub.activeByLabel) {
        if (!owners.size) continue
        const button = `button[aria-label="${quote(label)}"]:not([aria-haspopup])`
        rules.push(`[class*="panelList"] > div:has(> ${button}), [class*="panelEntry"]:has(> ${button}) { background-color: var(--dsw-alias-interactive-bg-hover); }`)
      }
      const next = rules.join('\n')
      if (next !== hub.text) { hub.text = next; hub.style.textContent = next }
    },
    setActive(label, token, on) {
      let owners = hub.activeByLabel.get(label)
      const had = Boolean(owners?.has(token))
      if (on === had) return
      if (on) {
        if (!owners) { owners = new Set(); hub.activeByLabel.set(label, owners) }
        owners.add(token)
      } else {
        owners?.delete(token)
        if (owners && !owners.size) hub.activeByLabel.delete(label)
      }
      if (!hub.queued) {
        hub.queued = true
        queueMicrotask(() => hub.flush())
      }
    },
  }
  HIGHLIGHT_BY_HEAD.set(head, hub)
  return hub
}

const quote = (s) => String(s).replace(/["\\]/g, '\\$&')

function mainOf(snap) {
  return Object.values(snap?.byId ?? {}).find((s) => (s?.retainedBy?.mainView ?? 0) > 0)?.id || ''
}

/** DSH's 「most recent folder」 rule (navigation.ts recentWorkspace), optionally skipping the plugins'. */
function recentWorkspace(workspaces, sessions, skipPlugins) {
  let best, bestAt = -Infinity
  for (const w of workspaces?.items ?? []) {
    if (skipPlugins && HIDDEN.has(w.workspaceId)) continue
    let at = -Infinity
    for (const id of w.sessionIds) at = Math.max(at, sessions?.byId?.[id]?.updatedAt ?? -Infinity)
    if (at === -Infinity) at = Date.parse(w.createdAt) || 0
    if (best === undefined || at > bestAt) { best = w.workspaceId; bestAt = at }
  }
  return best
}

/**
 * 「新会话」 without a folder named goes where DSH would put it: the folder of the conversation on
 * screen, else the latest folder. When that is a plugin's, it goes to the user's latest project.
 * A folder the user picks explicitly is respected.
 */
const guards = new WeakMap()
export function guardNewSession(ui, lists, addWorkspace) {
  if (!ui?.startSession) return () => {}
  const existing = guards.get(ui)
  if (existing) { existing.references++; return existing.release }
  const original = ui.startSession
  const guarded = function (workspaceId, options) {
    try {
      if (workspaceId === undefined && HIDDEN.size) {
        const ws = lists.workspaces()?.getSnapshot?.()
        const ss = lists.sessions()?.getSnapshot?.()
        const main = mainOf(ss)
        const current = main ? ws?.items?.find((w) => w.sessionIds.includes(main))?.workspaceId : undefined
        const target = current ?? (ws?.phase === 'ready' && ss?.phase === 'ready' ? recentWorkspace(ws, ss, false) : undefined)
        if (target !== undefined && HIDDEN.has(target)) {
          const other = recentWorkspace(ws, ss, true)
          if (other) return original.call(this, other, options)
          // The ordinary New Session action needs a public workspace. Use DSH's
          // own folder picker so cancellation leaves all existing sessions intact.
          return addWorkspace(options)
        }
      }
    } catch {}
    return original.call(this, workspaceId, options)
  }
  guarded.__dshPluginGuard = true
  ui.startSession = guarded
  const record = {references: 1, release() {
    if (--record.references > 0) return
    if (ui.startSession === guarded) ui.startSession = original
    guards.delete(ui)
  }}
  guards.set(ui, record)
  return record.release
}

/**
 * @param ctx               the client context
 * @param opts.name         the plugin (for the style element's id)
 * @param opts.label        the plugin's entry in the sidebar (its aria-label)
 * @param opts.workspaceId  () => the plugin's workspace id ('' while unknown)
 * @param opts.isOwned      (sessionId) => whether the session is one of the plugin's
 * @param opts.isLeftover   (summary) => a session in the plugin's folder that is the plugin's although
 *                          no object points to it any more (an older build's); hidden with the folder
 * @param opts.subscribe    (listener) => unsubscribe — when the plugin's sessions change
 * @param opts.refresh      () => Promise — re-read the plugin's sessions
 * @param opts.loaded       () => whether the plugin's sessions have been read at least once
 * @returns dispose
 */
export function installSidebarMask(ctx, { name, label, workspaceId, isOwned, isLeftover = () => false, subscribe, refresh, loaded = () => true }) {
  const get = (key) => ctx[key] ?? ctx.get?.(key)
  const lists = { sessions: () => get('sessions')?.list, workspaces: () => get('workspaces')?.list }
  const layout = get('layout')
  const ui = get('uiWorkspace')
  const releaseGuard = guardNewSession(ui, lists, options => {
    const label = get('shortcuts')?.catalog?.getSnapshot?.()?.find?.(row => row.id === 'workspace.add')?.label
    const add = label && [...document.querySelectorAll('button[aria-label]')].find(button => button.getAttribute('aria-label') === label)
    if (add) { add.click(); return }
    // Older shells may expose a native picker without a shortcut registry.
    return ui.pickDirectory?.().then(async path => {
      if (!path) return
      const workspace = await get('workspaces').create({path})
      if (workspace?.workspaceId && !HIDDEN.has(workspace.workspaceId)) ui.startSession(workspace.workspaceId, options)
    }).catch(error => console.warn('DSH_CREATOR_DESK_PICK_WORKSPACE', error?.message))
  })

  const head = document.head
  const style = document.createElement('style')
  style.id = `${name}-sidebar`
  head.append(style)
  const highlightHub = getHighlightHub(head)
  highlightHub.refs++
  const highlightToken = Symbol(name)
  let text = ''
  let registered = new Set()
  const redirected = new Set()

  const render = () => {
    const value=workspaceId()
    const ownedWorkspaces=new Set((Array.isArray(value)?value:[value]).filter(Boolean))
    for(const id of registered)if(!ownedWorkspaces.has(id))HIDDEN.delete(id)
    for(const id of ownedWorkspaces)HIDDEN.set(id,name)
    registered=ownedWorkspaces
    const ss = lists.sessions()?.getSnapshot?.()
    const wl = lists.workspaces()?.getSnapshot?.()
    const main = mainOf(ss)
    const panel = layout?.panelInfo?.getSnapshot?.()?.activePanelId ?? null
    const items=(wl?.items || []).filter(w=>ownedWorkspaces.has(w.workspaceId))
    const archived = new Set(wl?.archivedSessionIds ?? [])
    const ours = Object.keys(ss?.byId ?? {}).filter((id) => isOwned(id))
    // DSH may open a blank here on startup while we redirect to the user's own workspace.
    // Only actual conversations outside the plugin's ownership keep this folder visible.
    const hide = ours.map((id) => `[data-row-key="session:${quote(id)}"]`)
    for(const item of items){
      const strangers = loaded() && item.sessionIds.some(id =>
        !isOwned(id) && !archived.has(id) && ss?.byId?.[id] && !ss.byId[id].blank && !isLeftover(ss.byId[id]))
      if(strangers)continue
      const row = `[data-row-key="workspace:${quote(item.workspaceId)}"]`
      hide.push(row, `[class*="groupSection"]:has(> ${row})`, `[class*="groupSection"]:has(> * > ${row})`)
    }
    const next = hide.length ? `${hide.join(',\n')} { display: none !important; }` : ''
    if (next !== text) { text = next; style.textContent = next }
    highlightHub.setActive(label, highlightToken, Boolean(main && panel === null && isOwned(main)))

    // A blank session of DSH's own that opened in our folder (DSH's startup picks its latest
    // folder): move the user to a new conversation in their own project instead.
    if (loaded() && main && items.some(item=>item.sessionIds.includes(main)) && ss.byId[main]?.blank && !isOwned(main) && !redirected.has(main)) {
      redirected.add(main)
      Promise.resolve(refresh?.()).then(() => {
        const ss2 = lists.sessions()?.getSnapshot?.()
        if (isOwned(main) || mainOf(ss2) !== main || !ss2?.byId?.[main]?.blank) return
        const other = recentWorkspace(lists.workspaces()?.getSnapshot?.(), ss2, true)
        if (other) ui?.startSession?.(other)
      }).catch(() => {})
    }
  }

  let queued = false
  const schedule = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; try { render() } catch {} }) }
  const offs = [
    subscribe?.(schedule),
    lists.sessions()?.subscribe?.(schedule),
    lists.workspaces()?.subscribe?.(schedule),
    layout?.panelInfo?.subscribe?.(schedule),
  ].filter(Boolean)
  schedule()
  return () => {
    for (const off of offs) { try { off() } catch {} }
    for(const id of registered)HIDDEN.delete(id)
    highlightHub.setActive(label, highlightToken, false)
    if (--highlightHub.refs <= 0) {
      highlightHub.style.remove()
      HIGHLIGHT_BY_HEAD.delete(head)
    }
    releaseGuard()
    style.remove()
  }
}
