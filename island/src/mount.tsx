/**
 * 把一块 HeroUI 界面挂进宿主给的容器：自带 React 19，放在 Shadow DOM 里，
 * 样式和宿主（DSH，React 18）互不影响。深浅色跟着宿主根节点的 data-theme 走。
 *
 *   const island = window.__dshDeskIsland.mount(container, { view: 'inbox', state, actions })
 *   island.update({ state, actions })   // 数据变了
 *   island.unmount()
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { UNSAFE_PortalProvider } from 'react-aria'
// react-aria 的 Shadow DOM 支持默认是关的：不开这个开关，它的 usePress 在影子树里
// 认不出真实点击（pointerup 到 document 时 target 已被改写成宿主），按钮、勾选框
// 看着能点、实际全无反应，只有程序触发的 click 才走。必须在任何组件渲染前打开。
// @ts-expect-error react-stately 的内部开关，没有公开的导出路径
import { enableShadowDOM } from 'react-stately/private/flags/flags'
import Inbox from './Inbox'
import type { InboxActions, InboxState } from './types'
import CSS from './theme.css'

enableShadowDOM()

export const VERSION = 2

type Props = { view: 'inbox'; state: InboxState; actions: InboxActions; bare?: boolean }

export function mount(container: HTMLElement, props: Props) {
  const host = document.createElement('div')
  host.className = 'dsh-desk-island'
  host.style.cssText = 'display:block;width:100%;height:100%;overflow:auto;'
  container.appendChild(host)
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = CSS
  const app = document.createElement('div')
  app.className = 'island-root'
  app.style.minHeight = '100%'
  // 弹层（下拉、提示）也画在岛里，不然到了 document.body 就没有样式了。
  const layer = document.createElement('div')
  layer.className = 'island-root'
  shadow.append(style, app, layer)

  const theme = () => {
    const dark = document.documentElement.dataset.theme === 'dark' || document.documentElement.classList.contains('dark')
    host.setAttribute('data-theme', dark ? 'dark' : 'light')
  }
  theme()
  const watch = new MutationObserver(theme)
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })

  // 岛里打字时别让宿主的快捷键接走（事件冒出 Shadow DOM 后宿主只看到外壳）。
  const keep = (e: KeyboardEvent) => {
    const t = e.composedPath()[0] as HTMLElement | undefined
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) e.stopPropagation()
  }
  host.addEventListener('keydown', keep)

  const root = createRoot(app)
  let current = props
  const render = () => {
    root.render(
      <StrictMode>
        <UNSAFE_PortalProvider getContainer={() => layer}>
          <Inbox state={current.state} actions={current.actions} bare={current.bare} />
        </UNSAFE_PortalProvider>
      </StrictMode>,
    )
  }
  render()
  return {
    update(next: Partial<Props>) {
      current = { ...current, ...next }
      render()
    },
    unmount() {
      watch.disconnect()
      host.removeEventListener('keydown', keep)
      root.unmount()
      host.remove()
    },
  }
}

declare global {
  interface Window { __dshDeskIsland?: { version: number; mount: typeof mount } }
}
window.__dshDeskIsland = { version: VERSION, mount }
