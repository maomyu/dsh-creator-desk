/**
 * Local pictures and videos straight from disk: DSH serves any local file to its own page at
 * `api/file?path=<absolute path>` (authenticated, cached by file version — the same address its
 * chat uses for images). A page shows a file by its path instead of having the plugin read it and
 * pass the bytes over the connection.
 *
 * Shared between plugins: copy as is.
 */

/** The page's address for a local file, or '' when the page cannot load one this way. */
export const ORIGINAL_MEDIA_PATH = 'api/media-desk/original'

export function fileRoute(path, route = 'api/file') {
  const p = String(path || '').replace(/\\/g, '/')
  if (!p.startsWith('/') || p.startsWith('//') || /[\u0000-\u001f\u007f]/u.test(p)) return ''
  return `${route}?path=${encodeURIComponent(p)}`
}

export function fileUrl(path, route) {
  const href = fileRoute(path, route)
  if (!href) return ''
  const base = typeof document === 'undefined' ? '' : document.baseURI
  if (!/^https?:/u.test(base) && !base.startsWith('dsh-app://app/')) return ''
  try { return new URL(href, base).href } catch { return '' }
}
