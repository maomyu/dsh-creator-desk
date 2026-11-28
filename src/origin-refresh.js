/**
 * 换原帖链接（工作台 0.5 · B 原帖身份）：只换同一个 workId 的链接。
 *
 * 从爆款雷达要一条新的小红书链接时，先认出这篇稿子已经有的作品身份；
 * 雷达带回的链接（或 workId）和它不一致就拒绝，旧链接原样留着。
 * 短链（xhslink.cn）先请雷达展开，展开后的完整落地链才算数。
 */
import { requirePeer } from './peers.js'
import { isXhsShortLink, xhsNoteId } from './xhs-links.js'
import { linkWorkId } from './source-link.js'
import { draftOrigin, refreshedWork } from './work-identity.js'

const fail = (code, message) => Object.assign(new Error(message), { code })
const need = (ok, code, message) => { if (!ok) throw fail(code, message) }

export async function refreshSourceLink({ desk, radar, id, url, title = '', force = false, pasted = '' }) {
  const draftId = String(id || '')
  const from = String(url || '')
  const draft = await desk.draft(draftId)
  const platform = String(from).includes('douyin') ? 'douyin' : 'xiaohongshu'
  let expected = linkWorkId(from) || draftOrigin(draft, platform)?.workId || ''

  const readShort = async (short) => {
    requirePeer('radar', radar)
    need(typeof radar.resolve === 'function', 'NEED_RADAR', '短链接要用爆款雷达展开，请先更新爆款雷达。')
    const full = (await radar.resolve({ url: short }))?.url || ''
    need(xhsNoteId(full), 'BAD_URL', '原分享链接没有展开成小红书笔记，未替换。')
    return full
  }

  let resolvedFrom = ''
  if (isXhsShortLink(from)) resolvedFrom = await readShort(from)

  if (pasted) {
    const raw = String(pasted).match(/https?:\/\/[^\s，。]+/)?.[0] || ''
    need(raw, 'BAD_URL', '没认出链接。小红书 App → 分享 → 复制链接，整段贴进来就行。')
    let to = raw
    if (isXhsShortLink(raw)) to = raw === from ? resolvedFrom : await readShort(raw)
    const verdict = refreshedWork(expected || linkWorkId(resolvedFrom) || linkWorkId(raw), { url: to })
    need(verdict.ok, verdict.code, verdict.message)
    const next = await desk.swapLink(draftId, { from, to, resolvedFrom, note: '贴的分享链接' })
    return { url: to, draft: next }
  }

  if (resolvedFrom) {
    const verdict = refreshedWork(linkWorkId(resolvedFrom), { url: resolvedFrom })
    need(verdict.ok, verdict.code, verdict.message)
    await desk.swapLink(draftId, { from, to: resolvedFrom, resolvedFrom, note: '展开原分享链接' })
    return { url: resolvedFrom, cached: false }
  }

  requirePeer('radar', radar)
  need(radar.refreshLink, 'NEED_RADAR', '换新链接要用爆款雷达 0.4.3 或更新的版本。也可以在小红书 App 里分享这篇，把链接贴进来。')
  const result = await radar.refreshLink({ url: from, title: String(title || ''), force: force === true, ...(expected ? { workId: expected } : {}) })
  if (!result?.url) return { url: '', reason: result?.reason || '没找到新链接。' }
  const verdict = refreshedWork(expected, result)
  need(verdict.ok, verdict.code, verdict.message)
  await desk.swapLink(draftId, { from, to: result.url, note: result.cached ? '雷达里已有' : '重新搜到' })
  return { url: result.url, cached: Boolean(result.cached) }
}
