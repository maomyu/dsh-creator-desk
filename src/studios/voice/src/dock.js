/** The main DSH session owns the native preview column. Only opened resources go there. */
export function createDock(ctx) {
  const get = (name) => ctx[name] ?? ctx.get?.(name)
  const sidebar = () => get('sidebarRight')
  const mounted = () => sidebar()?.mounted?.getSnapshot?.()

  return {
    mounted,
    subscribe: (fn) => sidebar()?.mounted?.subscribe?.(fn) || (() => {}),
    async open(sessionId) {
      const workspace = get('uiWorkspace')
      if (!workspace?.openSession) throw new Error('这个版本的 DSH 不能从插件打开会话。')
      if (mounted() === sessionId) {
        // DSH can keep the Session mounted behind a global panel (e.g. Radar).
        const layout = get('layout')
        if (layout?.panelInfo?.getSnapshot()?.activePanelId) layout.selectPanel(null)
        return
      }
      try { workspace.openSession(sessionId) } catch (error) {
        const sessions = get('sessions')
        if (!String(error?.message).startsWith('sessions.retain: unknown session') || !sessions?.refresh) throw error
        // A reload or second window can have a stale catalog even though the
        // host has the session. Refresh the catalog, keeping its exact identity.
        await sessions.refresh()
        workspace.openSession(sessionId)
      }
      // Wait for navigation to bind this exact session before using its input or sidebar.
      const mount = sidebar()?.mounted
      if (!mount || mounted() === sessionId) return
      await new Promise((resolve, reject) => {
        const off = mount.subscribe(() => {
          if (mounted() !== sessionId) return
          clearTimeout(timeout)
          off()
          resolve()
        })
        const timeout = setTimeout(() => {
          off()
          reject(new Error('会话还没打开，请重试。'))
        }, 5000)
      })
    },
    async link(url) {
      const target = new URL(url)
      if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password || !mounted()) return false
      sidebar().openTab('browser', { params: { url }, destination: 'sidebar' })
      return true
    },
    async file(path, sessionId) {
      if (mounted() !== sessionId) throw new Error('请先打开这个文件所属的工作台会话。')
      const name = String(path || '').replace(/\\/g, '/')
      if (!name.startsWith('/') || name.startsWith('//') || name.split('/').includes('..')) throw new Error('这个文件暂时无法预览。')
      const address = `dsh-resource://file/session/${encodeURIComponent(sessionId)}/${name.split('/').map(encodeURIComponent).join('/')}`
      sidebar().openResource(address, { destination: 'sidebar' })
    },
  }
}
