/** 数字写成中文习惯：12.4 万、3,456；没有就写「—」，不编。 */
export function count(n?: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—'
  if (n >= 1e8) return `${trim(n / 1e8)} 亿`
  if (n >= 1e4) return `${trim(n / 1e4)} 万`
  return n.toLocaleString('zh-CN')
}

const trim = (x: number) => (x >= 100 ? Math.round(x).toString() : x.toFixed(1).replace(/\.0$/, ''))

export function multiple(m?: number | null): string {
  if (m == null || !Number.isFinite(m)) return '—'
  return `${m >= 10 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, '')}×`
}

export const PLATFORM: Record<string, string> = { douyin: '抖音', xiaohongshu: '小红书', wechat: '公众号' }
export const platformName = (p: string) => PLATFORM[p] || p

/** 标题里的话题标签收起来：只留正文 */
export function plainTitle(t: string): string {
  const s = String(t || '').replace(/#[^\s#]+/g, '').replace(/\s+/g, ' ').trim()
  return s || String(t || '').trim() || '无标题'
}

export const short = (t: string, n: number) => (Array.from(t).length > n ? Array.from(t).slice(0, n - 1).join('') + '…' : t)
