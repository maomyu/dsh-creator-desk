import { isXhsShortLink, xhsNoteId } from './xhs-links.js'

export const onHost = (hostname, domain) => hostname === domain || hostname.endsWith(`.${domain}`)

/**
 * 原帖身份（B · 收尾执行清单）：同一条作品在分享链、完整链、带参数链下都得到同一个 workId。
 *   xiaohongshu:6a1ae02200000000350244d9   24 位十六进制，统一小写
 *   douyin:7400000000000000001             纯数字
 * 短链（xhslink.cn、v.douyin.com）展开前不知道是哪一篇，workId 为空。
 */
export function workIdFor(platform, itemId) {
  const id = String(itemId || '').trim()
  if (platform === 'xiaohongshu') return /^[a-f\d]{24}$/i.test(id) ? `xiaohongshu:${id.toLowerCase()}` : ''
  if (platform === 'douyin') return /^\d{10,30}$/.test(id) ? `douyin:${id}` : ''
  return ''
}

/** 一条链接或一个已经认出来的作品（{ platform, id|itemId, workId }）的 workId；认不出时为空串。 */
export function linkWorkId(value) {
  if (!value) return ''
  if (typeof value === 'object') return value.workId || workIdFor(value.platform, value.id || value.itemId)
  const link = sourceLink(value)
  return link?.workId || ''
}

export function referenceUrl(value) {
  const raw = String(value || '').match(/https?:\/\/[^\s<>"「」【】]+/i)?.[0]?.replace(/[，。！？；、）]+$/, '')
  if (!raw || raw.length > 8000) return ''
  try {
    const u = new URL(raw)
    return u.username || u.password || u.port ? '' : raw
  } catch { return '' }
}

export function sourceLink(value) {
  const raw = referenceUrl(value)
  if (!raw) return null
  let u
  try { u = new URL(raw) } catch { return null }
  if (u.username || u.password || u.port) return null
  if (isXhsShortLink(raw) || onHost(u.hostname, 'xiaohongshu.com')) {
    const id = xhsNoteId(raw)
    return { url: raw, platform: 'xiaohongshu', id, workId: workIdFor('xiaohongshu', id), short: isXhsShortLink(raw), token: u.searchParams.get('xsec_token') || '' }
  }
  if (onHost(u.hostname, 'douyin.com') || onHost(u.hostname, 'iesdouyin.com')) {
    const match = u.pathname.match(/\/(video|note)\/(\d{10,30})(?:\/|$)/)
    const rawId = match?.[2] || u.searchParams.get('modal_id') || u.searchParams.get('aweme_id') || ''
    const id = /^\d{10,30}$/.test(rawId) ? rawId : ''
    return { url: raw, platform: 'douyin', id, workId: workIdFor('douyin', id), short: u.hostname === 'v.douyin.com', kind: match?.[1] === 'note' ? 'images' : match ? 'video' : '' }
  }
  return null
}

export function draftSourceLink(draft, platform) {
  const origin = draft?.referenceLinks?.[platform]
  return origin || draft?.source?.sources?.find(item => item.url)?.url || draft?.link || draft?.sample?.url || draft?.refs?.[platform]?.sourceUrl || ''
}

export function sameSource(left, right) {
  if (!left || !right) return false
  if (left === right) return true
  const a = sourceLink(left), b = sourceLink(right)
  return Boolean(a?.workId && a.workId === b?.workId)
}

export function hasOriginal(draft, platform, url = draftSourceLink(draft, platform)) {
  const ref = draft?.refs?.[platform]
  return Boolean(ref?.shots?.length && (ref.kind === 'images' || ref.video) && (!ref.sourceUrl || !url || sameSource(ref.sourceUrl, url)))
}
