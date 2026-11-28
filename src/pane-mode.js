/**
 * 右侧面板显示哪一块，以及这一屏要不要摆对话。
 *
 * - `study`：拆解页，沿用原来的旧页面。
 * - `stage`：工作台画布。
 */

/** 顶栏那五页（和 config.pages() 同一份 id、同一个顺序）。选题箱是单独一页（0.12）：任何对话里都能随时选题。 */
export const DESK_PAGES = ['home', 'inbox', 'write', 'cal', 'review']

/** 顶栏那五页的名字。页面条只从这里取，别再另抄一份。 */
export const DESK_PAGE_LABELS = { home: '本周', inbox: '选题箱', write: '成稿', cal: '排期', review: '复盘' }

/** 打开工作台先落在「成稿」：没有打开的稿子时是一张「还没有打开的稿子」的卡。 */
export const DESK_START_PAGE = 'write'

/** 顶栏页面条要的 [{id,label,count}]：id 和顺序只有 DESK_PAGES 一份。 */
export function deskPages(counts = {}) {
  return DESK_PAGES.map((id) => ({ id, label: DESK_PAGE_LABELS[id], count: id === 'write' ? 0 : Number(counts[id]) || 0 }))
}

export function paneMode(owner, page) {
  const tab = page || 'home'
  // 拆解默认翻它自己的那一页；顶栏点别的页一样能翻走（选题箱在任何对话里都能用）。
  if (owner?.kind === 'study' && tab === 'study') return 'study'
  return 'stage'
}

/** 这是工作台首页那一段（列表页都挂在它上面）。 */
export const isHome = (owner) => Boolean(owner) && owner.kind === 'desk' && !owner.batchRun
