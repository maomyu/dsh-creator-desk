/**
 * Heat signals for one sample set. Pure functions: the store calls them when a
 * page arrives, the board renders the result, the skills explain it.
 *
 * Rules (thresholds also written in dshdesk-douyin-radar / -xiaohongshu-radar):
 *   超常      likes ≥ 3 × the batch median (needs ≥ 5 rows with likes)
 *   干货型    collects / likes ≥ 30 %
 *   争议型    comments / likes ≥ 3 %
 *   小号爆款  likes ≥ 3 × median and author followers < 10 000 (when known)
 * Nothing is inferred from a missing number.
 */
export const HOT_MULTIPLE = 3
export const MIN_ROWS_FOR_MEDIAN = 5
export const SMALL_ACCOUNT = 10_000

export function median(values) {
  const list = values.filter(v => Number.isFinite(v)).sort((a, b) => a - b)
  if (!list.length) return null
  const mid = Math.floor(list.length / 2)
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2
}

/** Ratio as a whole percentage, or null when either side is unknown. */
function percent(part, whole) {
  return Number.isFinite(part) && Number.isFinite(whole) && whole > 0 ? Math.round((part / whole) * 100) : null
}

/**
 * @param {{ metrics: { likes, comments, collects }, author: { followers } }[]} rows
 * @returns {{ median: number|null, rows: { multiple: number|null, tags: string[], collectRate: number|null, commentRate: number|null }[] }}
 */
export function heat(rows) {
  const likes = rows.map(r => r?.metrics?.likes).filter(Number.isFinite)
  const base = likes.length >= MIN_ROWS_FOR_MEDIAN ? median(likes) : null
  return {
    median: base,
    rows: rows.map(r => {
      const m = r?.metrics || {}
      const multiple = base && Number.isFinite(m.likes) ? Math.round((m.likes / base) * 10) / 10 : null
      const collectRate = percent(m.collects, m.likes)
      const commentRate = percent(m.comments, m.likes)
      const tags = []
      const hot = multiple !== null && multiple >= HOT_MULTIPLE
      if (hot) tags.push('超常')
      if (collectRate !== null && collectRate >= 30) tags.push('干货型')
      if (commentRate !== null && commentRate >= 3) tags.push('争议型')
      const followers = r?.author?.followers
      if (hot && Number.isFinite(followers) && followers < SMALL_ACCOUNT) tags.push('小号爆款')
      return { multiple, tags, collectRate, commentRate }
    }),
  }
}
