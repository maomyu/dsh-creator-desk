/** Only the platform's actual hosts can establish a note identity. */
export function xhsNoteId(value) {
  try {
    const u = new URL(String(value))
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password ||
      !(u.hostname === 'xiaohongshu.com' || u.hostname.endsWith('.xiaohongshu.com'))) return ''
    return u.pathname.match(/^\/(?:explore|discovery\/item)\/([a-f\d]{24})(?:\/|$)/i)?.[1].toLowerCase() || ''
  } catch { return '' }
}

export function isXhsShortLink(value) {
  try {
    const u = new URL(String(value))
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password &&
      ['xhslink.cn', 'www.xhslink.cn', 'xhslink.com', 'www.xhslink.com'].includes(u.hostname)
  } catch { return false }
}
