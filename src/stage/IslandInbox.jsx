import { useEffect, useRef, useState } from 'react'

// Compiled only into the shipped client. Mounting the other workbenches never
// downloads the inbox's separate React runtime, components or styles.
const asset = typeof __DSH_INBOX_ASSET__ === 'string' ? __DSH_INBOX_ASSET__ : ''
const BOARD_THEME_EVENT = 'dsh:boardui:theme'
let loading
export function hasInboxIsland() {
  return Boolean(asset || (typeof window !== 'undefined' && window.__dshDeskIsland))
}
function loadIsland() {
  if (!asset) return Promise.resolve(window.__dshDeskIsland)
  if (!loading) loading = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL(asset, document.baseURI).href
    script.onload = () => {
      script.remove()
      if (window.__dshDeskIsland?.mount) resolve(window.__dshDeskIsland)
      else reject(new Error('选题箱组件未就绪。'))
    }
    script.onerror = () => { script.remove(); reject(new Error('选题箱加载失败。')) }
    document.head.appendChild(script)
  }).catch(error => { loading = undefined; throw error })
  return loading
}

function readBoardTheme(el) {
  const board = el?.closest?.('.dsh-boardui')
  if (board) {
    const attr = board.getAttribute?.('data-theme')
    if (attr === 'dark' || attr === 'light') return attr
    return board.classList?.contains?.('dark') ? 'dark' : 'light'
  }
  const root = globalThis.document?.documentElement
  const dark = root?.dataset?.theme === 'dark' || root?.classList?.contains?.('dark')
  return dark ? 'dark' : 'light'
}

function syncIslandTheme(el, explicitTheme) {
  if (!el) return
  const theme = explicitTheme || readBoardTheme(el)
  if (el.getAttribute?.('data-theme') !== theme) el.setAttribute?.('data-theme', theme)
  const shadowHost = el.querySelector?.('.dsh-desk-island') || el.firstElementChild
  if (shadowHost && shadowHost.getAttribute?.('data-theme') !== theme) {
    shadowHost.setAttribute?.('data-theme', theme)
  }
}

export default function IslandInbox({ state, actions, bare = false }) {
  const host = useRef(null), island = useRef(null)
  const latest = useRef(null)
  latest.current = { state, actions, bare }
  const [missing, setMissing] = useState(''), [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    const el = host.current
    if (!el) return
    syncIslandTheme(el)
    loadIsland().then(view => {
      if (!live) return
      island.current = view.mount(el, { view: 'inbox', ...latest.current })
      syncIslandTheme(el)
    }).catch(error => { if (live) setMissing(error?.message || '选题箱加载失败。') })
    return () => { live = false; island.current?.unmount(); island.current = null }
  }, [attempt])

  useEffect(() => {
    const el = host.current
    if (!el) return
    let active = true
    syncIslandTheme(el)
    const board = el.closest?.('.dsh-boardui')
    const root = globalThis.document?.documentElement
    const observers = []
    if (typeof MutationObserver === 'function') {
      if (board) {
        const boardWatch = new MutationObserver(() => {
          if (active) syncIslandTheme(el)
        })
        boardWatch.observe(board, { attributes: true, attributeFilter: ['data-theme', 'class'] })
        observers.push(boardWatch)
      }
      if (root) {
        const rootWatch = new MutationObserver(() => {
          // Run after island mount's own root observer so .dsh-boardui stays authoritative.
          Promise.resolve().then(() => { if (active) syncIslandTheme(el) })
        })
        rootWatch.observe(root, { attributes: true, attributeFilter: ['data-theme', 'class'] })
        observers.push(rootWatch)
      }
    }
    const onTheme = (event) => {
      if (!active) return
      const dark = event?.detail?.dark
      syncIslandTheme(el, typeof dark === 'boolean' ? (dark ? 'dark' : 'light') : undefined)
    }
    const win = globalThis.window
    win?.addEventListener?.(BOARD_THEME_EVENT, onTheme)
    return () => {
      active = false
      for (const observer of observers) observer.disconnect()
      win?.removeEventListener?.(BOARD_THEME_EVENT, onTheme)
    }
  }, [attempt])

  useEffect(() => { island.current?.update(latest.current) }, [state, actions, bare])

  if (missing) {
    return (
      <div className="rounded-instrument border border-dashed border-line-2 px-4 py-5 text-[12.5px] leading-[1.7] text-ink-3">
        {missing} <button type="button" onClick={() => { setMissing(''); setAttempt(n => n + 1) }}>重试</button>
      </div>
    )
  }
  return <div ref={host} data-testid="desk-island-inbox" className="h-full w-full" />
}
