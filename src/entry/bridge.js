/**
 * 工作台对别的台暴露的全局桥。新版只有 __dshMediaDesk 一个命名空间；
 * 旧名字和 dsh:media-desk:page 事件继续转发，雷达/视频/声音升级前不用改。
 */
export function installBridge({ scope, getDock, getOwned, open, openConversation, getPage, setPage, receive, show, breakdown, topics }) {
  const namespace = {
    version: 5,
    get dock() { return getDock() },
    get owned() { return getOwned() },
    get page() { return getPage() },
    open, receive, show, breakdown, topics,
    ...(openConversation && { openConversation }),
  }
  globalThis.__dshMediaDesk = namespace
  const legacy = [
    ['__dshMediaDeskDock', () => namespace.dock, () => {}],
    ['__dshMediaDeskOwned', () => namespace.owned, () => {}],
    ['__dshMediaDeskOpen', () => namespace.open, () => {}],
    ['__dshMediaDeskPage', () => namespace.page, (value) => setPage(value)],
  ]
  for (const [name, get, set] of legacy) {
    Object.defineProperty(globalThis, name, { configurable: true, enumerable: false, get, set })
  }
  scope?.effect?.(() => () => {
    // A remount may already have installed a newer namespace: only take down our own.
    if (globalThis.__dshMediaDesk !== namespace) return
    delete globalThis.__dshMediaDesk
    for (const [name] of legacy) delete globalThis[name]
  })
  return namespace
}

/** 挂载时读一次旧页面请求并清掉；雷达直接写 __dshMediaDeskPage 的路径。 */
export function consumePageSignal() {
  let page = ''
  try { page = globalThis.__dshMediaDeskPage || ''; delete globalThis.__dshMediaDeskPage } catch {}
  return page
}

/** 雷达用事件请求切页；返回解绑函数。 */
export function bindPageSignal(showPage, target = globalThis.window) {
  if (!target?.addEventListener) return () => {}
  const onPage = (event) => { if (event?.detail) showPage(event.detail) }
  target.addEventListener('dsh:media-desk:page', onPage)
  return () => target.removeEventListener('dsh:media-desk:page', onPage)
}
