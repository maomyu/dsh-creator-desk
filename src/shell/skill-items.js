/**
 * 客户端只取一次技能清单：
 * - 取到就缓存，之后每次挂载直接用；
 * - 取不到（宿主还没起来、op 报错）返回空列表，菜单不出现；
 * - 失败不缓存，下一次挂载还能再试。
 */

/** 只留 {name, title, hint}；名字为空或重复的条目丢掉。 */
export function normalizeSkillItems(value) {
  const seen = new Set()
  const items = []
  for (const entry of Array.isArray(value) ? value : []) {
    const name = typeof entry?.name === 'string' ? entry.name.trim() : ''
    if (!name || seen.has(name)) continue
    seen.add(name)
    items.push({
      name,
      title: typeof entry?.title === 'string' && entry.title.trim() ? entry.title.trim() : name,
      hint: typeof entry?.hint === 'string' ? entry.hint : '',
      source: entry?.source === 'user' ? 'user' : 'plugin',
    })
  }
  return items
}

/** @param api - 工作台的 remote 请求函数；返回 { load(): Promise<items> }。 */
export function createSkillItemsLoader(api) {
  let cached = null
  let pending = null
  return {
    load() {
      if (cached) return Promise.resolve(cached)
      if (!pending) {
        pending = Promise.resolve()
          .then(() => api({ op: 'skills' }))
          .then((result) => {
            cached = normalizeSkillItems(result?.skills)
            return cached
          })
          .catch(() => {
            pending = null
            return []
          })
      }
      return pending
    },
  }
}
