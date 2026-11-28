/**
 * The evidence board's order, shared by the page and the host: 「第 N 条」 in the conversation is
 * the N-th row the user sees (hottest first: heat multiple, then likes).
 */
export const byHeat = (a, b) => (b.heat?.multiple ?? -1) - (a.heat?.multiple ?? -1) || (b.metrics?.likes ?? -1) - (a.metrics?.likes ?? -1)
export const boardOrder = (samples) => [...(samples || [])].sort(byHeat)

/** Rows by their board numbers (1-based), or by evidenceId; unknown ones are left out, order kept. */
export function pickRows(samples, { ranks = [], evidenceIds = [] } = {}) {
  const rows = boardOrder(samples)
  const out = []
  for (const n of ranks) { const r = rows[Number(n) - 1]; if (r && !out.includes(r)) out.push(r) }
  for (const id of evidenceIds) { const r = rows.find((x) => x.evidenceId === id); if (r && !out.includes(r)) out.push(r) }
  return out
}

/** What the composer gets when a row is clicked: 「第 N 条（标题）：」. */
export function rowPrompt(n, title) {
  const t = String(title || '').replace(/\s+/g, ' ').trim()
  return `第 ${n} 条（${t.length > 24 ? t.slice(0, 23) + '…' : t || '无标题'}）：`
}

export function compact(n) {
  if (!Number.isFinite(n)) return '—'
  if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, '') + '亿'
  if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, '') + 'w'
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k'
  return String(n)
}
export const metricLine = (m = {}) => [
  Number.isFinite(m.likes) && '赞 ' + compact(m.likes),
  Number.isFinite(m.collects) && m.collects > 0 && '藏 ' + compact(m.collects),
  Number.isFinite(m.comments) && m.comments > 0 && !(Number.isFinite(m.collects) && m.collects > 0) && '评 ' + compact(m.comments),
].filter(Boolean).join(' · ')
export const heatTags = (h) => h ? [...(h.multiple >= 3 ? ['超常'] : []), ...(h.tags || []).filter((t) => t !== '超常')] : []
/** Header status of a study: samples and the request budget. */
export const studyStatus = (s) => !s ? '' : s.counts?.samples ? `${s.counts.samples} 样本 · ${s.used}/${s.budget} 次` : `还没取数 · ${s.used}/${s.budget} 次`

/** The original post, whole (every query parameter, xsec_token included), in DSH's browser tab. */
export function originalLink(url) {
  try {
    const u = new URL(String(url || ''))
    if (u.protocol !== 'https:' || u.username || u.password) return ''
    return u.href
  } catch { return '' }
}

