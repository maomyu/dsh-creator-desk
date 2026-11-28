/**
 * 原帖身份（B · 收尾执行清单）：同一条作品只有一个稳定的 workId。
 *
 *   一篇稿在某平台的原帖记在 draft.origins[platform]：
 *     { workId, shareUrl, url, source, collectedAt, updatedAt, history, replaced }
 *   shareUrl 是用户贴进来的原始分享链（可能是 xhslink 短链），
 *   url 是展开后的完整落地链，source 是这条身份从哪来，collectedAt 是第一次收下的时间。
 *
 * 换新链接只认同一个 workId：旧链接进 history，shareUrl 和 collectedAt 不动；
 * 真换了另一条作品时，旧记录整条留在 replaced 里。
 *
 * 旧稿没有 origins 也能读：draftOrigin() 从原来的 referenceLinks / refs.sourceUrl /
 * link / sample.url 反推 workId（标 legacy），不写坏旧字段。
 */
import { linkWorkId, sourceLink } from './source-link.js'

export const ORIGIN_SOURCES = { share: '分享链接', link: '原帖链接', radar: '雷达样本', upload: '本地上传' }
const HISTORY_MAX = 10
const REPLACED_MAX = 5
const platformOf = (workId) => String(workId || '').split(':')[0]

/** 一篇稿里可能记着原帖的全部链接，去重。 */
function draftLinks(draft, platform) {
  const links = [
    draft?.referenceLinks?.[platform], draft?.refs?.[platform]?.sourceUrl,
    draft?.link, draft?.sample?.url,
    ...Object.values(draft?.referenceLinks || {}),
    ...Object.values(draft?.refs || {}).map(ref => ref?.sourceUrl),
    ...(draft?.source?.sources || []).map(src => src?.url),
  ]
  const unique = [...new Set(links.filter(url => typeof url === 'string' && url))]
  return platform ? unique.filter(url => platformOf(linkWorkId(url)) === platform) : unique
}

/** 这篇稿子认得的全部作品身份（存过的 origins 加上现有链接能认出来的）。 */
export function originWorkIds(draft) {
  const ids = new Set()
  for (const origin of Object.values(draft?.origins || {})) if (origin?.workId) ids.add(origin.workId)
  for (const url of draftLinks(draft)) {
    const workId = linkWorkId(url)
    if (workId) ids.add(workId)
  }
  return ids
}

/** 这篇稿子在某个平台上的原帖身份，统一成同一种形状；没有时返回 null。 */
export function draftOrigin(draft, platform) {
  const stored = draft?.origins?.[platform]
  if (stored?.workId) return { ...stored, platform, history: Array.isArray(stored.history) ? [...stored.history] : [] }
  for (const url of draftLinks(draft, platform)) {
    const workId = linkWorkId(url)
    if (!workId) continue
    return {
      workId,
      platform: platform || sourceLink(url)?.platform || '',
      shareUrl: '',
      url,
      source: draft?.sample?.url === url ? 'radar' : 'link',
      collectedAt: '',
      updatedAt: '',
      history: [],
      legacy: true,
    }
  }
  return null
}

/** 这篇稿子在一个平台上的 workId；旧稿也能认出来，认不出为空串。 */
export function draftWorkId(draft, platform) {
  return draftOrigin(draft, platform)?.workId || ''
}

/**
 * 记下或更新一条原帖身份。同作品换链时旧 url 进 history（最多 10 条）；
 * 换成另一条作品时旧记录整条留在 replaced（最多 5 条），不丢。
 * 给不出 workId（比如短链还没展开）时不写，返回 null。
 */
export function recordOrigin(draft, platform, { shareUrl = '', url = '', source = '', at = new Date().toISOString(), note = '', priorUrl = '' } = {}) {
  const target = linkWorkId(url) || linkWorkId(shareUrl)
  if (!target || platformOf(target) !== platform) return null
  const prior = draft.origins?.[platform]
  const same = prior?.workId === target
  const next = {
    workId: target,
    shareUrl: shareUrl || (same ? prior.shareUrl : '') || '',
    url: url || shareUrl,
    source: source || (same ? prior.source : '') || 'link',
    collectedAt: same && prior.collectedAt ? prior.collectedAt : at,
    updatedAt: at,
    history: same && Array.isArray(prior.history) ? [...prior.history] : [],
  }
  if (same && prior.url && prior.url !== next.url) {
    next.history = [{ url: prior.url, ...(prior.shareUrl ? { shareUrl: prior.shareUrl } : {}), until: at, ...(note ? { note } : {}) }, ...next.history].slice(0, HISTORY_MAX)
  } else if (!same && priorUrl && priorUrl !== next.url) {
    next.history = [{ url: priorUrl, until: at, ...(note ? { note } : {}) }]
  }
  if (same && Array.isArray(prior.replaced) && prior.replaced.length) next.replaced = [...prior.replaced]
  if (prior && !same) next.replaced = [{ ...prior, until: at }, ...(next.replaced || [])].slice(0, REPLACED_MAX)
  draft.origins = { ...(draft.origins || {}), [platform]: next }
  return next
}

/**
 * 换新链接：只动 workId 相同的原帖记录，shareUrl 和 collectedAt 不动，旧链接进 history。
 * 旧稿没有 origins 时按换前的链接补一条，history 里留换前的那条。
 */
export function rotateOrigin(draft, workId, { shareUrl = '', url, at = new Date().toISOString(), note = '', priorUrl = '' } = {}) {
  if (!workId) return null
  const matched = Object.entries(draft?.origins || {}).filter(([, origin]) => origin?.workId === workId).map(([platform]) => platform)
  const platforms = matched.length ? matched : [platformOf(workId)]
  let saved = null
  for (const platform of platforms) {
    const origin = draft.origins?.[platform]
    saved = recordOrigin(draft, platform, {
      shareUrl: shareUrl || origin?.shareUrl || '',
      url,
      source: origin?.source,
      at,
      note,
      priorUrl: priorUrl || origin?.url || '',
    }) || saved
  }
  return saved
}

/**
 * 雷达换链的验收：只有同一个 workId 的链接才接受。
 * 雷达新版会带回 workId；旧版只给 url 时从 url 认作品身份。
 */
export function refreshedWork(expected, result) {
  const want = String(expected || '')
  const typed = typeof result?.workId === 'string' ? result.workId : ''
  const got = typed || linkWorkId(result?.url)
  if (!want) return { ok: false, code: 'WORK_UNKNOWN', message: '这篇稿件还没有原帖身份，先获取一次原帖再换链接。' }
  if (!got) return { ok: false, code: 'WORK_UNKNOWN', message: '没认出新链接是哪条作品，没有替换。' }
  if (got !== want) return { ok: false, code: 'NOT_SAME_NOTE', message: '雷达给的链接不是这篇原帖（作品身份对不上），没有替换。' }
  return { ok: true, workId: want }
}
