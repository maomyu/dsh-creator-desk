/**
 * Links open in DSH's own browser tab (插件规划/39d) — the same right-hand tab a link from a
 * conversation opens in, with whatever the browser enhancement plugin (dsh-tab-browser:
 * Chrome, extensions, logins) adds to it. The plugin draws no browser of its own.
 *
 * The workbench content stays in the main conversation. External previews open beside it.
 */
import { useCallback } from 'react'

/** Set by the client entry: { link(url, sessionId?) → Promise<boolean> }. */
export const links = { dock: null }

export function openLink(url) {
  const target = String(url || '')
  if (!/^https?:\/\//i.test(target)) return Promise.resolve(false)
  if (links.dock) return links.dock.link(target)
  try { window.open(target, '_blank', 'noopener,noreferrer') } catch {}
  return Promise.resolve(false)
}

/** Kept for the pages that call it: a link opens in DSH's browser tab. */
export function useOpenLink() {
  return useCallback((url) => { openLink(url).catch((e) => console.warn('工作台无法打开链接', e.message)) }, [])
}
