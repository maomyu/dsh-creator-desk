import { useEffect, useLayoutEffect, useState } from 'react'

const STORAGE_KEY = 'dsh-boardui-theme'
const LEGACY_KEY = 'vw-boardui-theme'
const THEME_EVENT = 'dsh:boardui:theme'

export function readInitialBoardDark() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY)
    if (saved === 'dark') return true
    if (saved === 'light') return false
  } catch {}
  try {
    const root = globalThis.document?.documentElement
    if (root?.dataset?.theme === 'dark' || root?.classList?.contains?.('dark')) return true
    if (root?.dataset?.theme === 'light') return false
    return Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.matches)
  } catch {
    return false
  }
}

export function setBoardDark(nextDark) {
  const dark = Boolean(nextDark)
  try {
    localStorage.setItem(STORAGE_KEY, dark ? 'dark' : 'light')
    localStorage.setItem(LEGACY_KEY, dark ? 'dark' : 'light')
  } catch {}
  try {
    globalThis.window?.dispatchEvent?.(new CustomEvent(THEME_EVENT, { detail: { dark } }))
  } catch {}
  return dark
}

export function useBoardTheme() {
  const [dark, setDarkState] = useState(readInitialBoardDark)

  useEffect(() => {
    const win = globalThis.window
    if (!win?.addEventListener) return
    const onTheme = (event) => {
      if (typeof event?.detail?.dark === 'boolean') setDarkState(event.detail.dark)
    }
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY || event.key === LEGACY_KEY) {
        if (event.newValue === 'dark') setDarkState(true)
        else if (event.newValue === 'light') setDarkState(false)
      }
    }
    win.addEventListener(THEME_EVENT, onTheme)
    win.addEventListener('storage', onStorage)
    return () => {
      win.removeEventListener(THEME_EVENT, onTheme)
      win.removeEventListener('storage', onStorage)
    }
  }, [])

  const update = (next) => {
    const value = typeof next === 'function' ? next(dark) : next
    setDarkState(Boolean(value))
    setBoardDark(Boolean(value))
  }

  return [dark, update]
}

export function openMediaProvidersSettings(focus) {
  const hub = globalThis.__dshMediaProviders
  if (hub?.open) {
    hub.open(focus)
    return true
  }
  return false
}

// Ref-counted DSH shell takeover using direct data-* attributes instead of root-level :has() rules.
// Removal is coalesced via queueMicrotask so studio-to-studio switches never drop/re-add root attributes.
const TAKEOVER_STATE = (globalThis.__dshBoardUiTakeover ??= {
  owners: new Map(), // token -> { accent, phaseEl }
  markedPhases: new Set(),
  markedFrame: null,
  markedMainCol: null,
  markedSidebarCol: null,
  markedMainSlot: null,
  markedGlobalPanel: null,
  queued: false,
})

function syncBoardShellTakeover() {
  TAKEOVER_STATE.queued = false
  const doc = globalThis.document
  if (!doc?.querySelector) return
  const activeOwners = [...TAKEOVER_STATE.owners.values()]
  const activePhases = new Set(activeOwners.map(o => o.phaseEl).filter(Boolean))
  for (const prev of TAKEOVER_STATE.markedPhases) {
    if (!activePhases.has(prev)) {
      prev.removeAttribute?.('data-boardui-hide-header')
      TAKEOVER_STATE.markedPhases.delete(prev)
    }
  }
  for (const phase of activePhases) {
    if (!phase.hasAttribute?.('data-boardui-hide-header')) phase.setAttribute?.('data-boardui-hide-header', '')
    TAKEOVER_STATE.markedPhases.add(phase)
  }

  const root = doc.querySelector('[data-slot="root"]')
  const mainSlot = root?.querySelector?.('[data-slot="main"]') || null
  let frameEl = mainSlot
  while (frameEl && frameEl.parentElement !== root) frameEl = frameEl.parentElement
  if (!frameEl) frameEl = root?.firstElementChild || null
  if (!activeOwners.length || !frameEl) {
    TAKEOVER_STATE.markedFrame?.removeAttribute?.('data-boardui-takeover')
    TAKEOVER_STATE.markedFrame?.removeAttribute?.('data-boardui-takeover-accent')
    TAKEOVER_STATE.markedMainCol?.removeAttribute?.('data-boardui-main-col')
    TAKEOVER_STATE.markedSidebarCol?.removeAttribute?.('data-boardui-sidebar-col')
    TAKEOVER_STATE.markedMainSlot?.removeAttribute?.('data-boardui-main')
    TAKEOVER_STATE.markedGlobalPanel?.removeAttribute?.('data-boardui-global-panel')
    TAKEOVER_STATE.markedFrame = null
    TAKEOVER_STATE.markedMainCol = null
    TAKEOVER_STATE.markedSidebarCol = null
    TAKEOVER_STATE.markedMainSlot = null
    TAKEOVER_STATE.markedGlobalPanel = null
    return
  }

  const accent = activeOwners.at(-1)?.accent || ''
  if (TAKEOVER_STATE.markedFrame && TAKEOVER_STATE.markedFrame !== frameEl) {
    TAKEOVER_STATE.markedFrame.removeAttribute?.('data-boardui-takeover')
    TAKEOVER_STATE.markedFrame.removeAttribute?.('data-boardui-takeover-accent')
  }
  if (!frameEl.hasAttribute('data-boardui-takeover')) frameEl.setAttribute('data-boardui-takeover', '')
  if (frameEl.getAttribute('data-boardui-takeover-accent') !== accent) frameEl.setAttribute('data-boardui-takeover-accent', accent)
  TAKEOVER_STATE.markedFrame = frameEl

  let mainCol = mainSlot
  while (mainCol && mainCol.parentElement !== frameEl) mainCol = mainCol.parentElement
  const sidebarSlot = frameEl.querySelector('[data-slot="sidebar"]')
  let sidebarCol = sidebarSlot?.parentElement === frameEl ? sidebarSlot : sidebarSlot?.parentElement || null
  while (sidebarCol && sidebarCol.parentElement !== frameEl) sidebarCol = sidebarCol.parentElement
  if (sidebarCol === mainCol) sidebarCol = null
  const globalPanel = mainSlot?.closest?.('[data-global-panel]') || null

  const syncEl = (key, next, attr) => {
    const prev = TAKEOVER_STATE[key]
    if (prev && prev !== next) prev.removeAttribute?.(attr)
    if (next && !next.hasAttribute?.(attr)) next.setAttribute?.(attr, '')
    TAKEOVER_STATE[key] = next || null
  }
  syncEl('markedMainCol', mainCol, 'data-boardui-main-col')
  syncEl('markedSidebarCol', sidebarCol, 'data-boardui-sidebar-col')
  syncEl('markedMainSlot', mainSlot, 'data-boardui-main')
  syncEl('markedGlobalPanel', globalPanel, 'data-boardui-global-panel')
}

export function useBoardShellTakeover(active, accent = '', anchorRef = null, sessionKey = '') {
  useLayoutEffect(() => {
    if (!active) return
    const token = Symbol(accent || 'boardui')
    const phaseEl = anchorRef?.current?.closest?.('[data-phase]') || null
    TAKEOVER_STATE.owners.set(token, { accent: String(accent || ''), phaseEl })
    syncBoardShellTakeover()
    return () => {
      TAKEOVER_STATE.owners.delete(token)
      if (!TAKEOVER_STATE.queued) {
        TAKEOVER_STATE.queued = true
        queueMicrotask(syncBoardShellTakeover)
      }
    }
  }, [active, accent, anchorRef, sessionKey])
}
