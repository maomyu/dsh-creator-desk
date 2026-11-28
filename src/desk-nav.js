/**
 * 顶栏页面条与画布页签之间那份「现在在哪一页」的判断。
 *
 * 页面条点一下有两件事可能发生：当前对象已经高亮这一页，就只翻画布的页签；
 * 否则换回工作台首页的会话，把这一页摆出来。这里只有纯函数，界面和测试共用。
 */

export const STAGE_TABS = [
  { key: 'week', label: '本周' },
  { key: 'doc', label: '成稿' },
  { key: 'topics', label: '选题' },
  { key: 'schedule', label: '排期' },
  { key: 'review', label: '复盘' },
]

/** 画布页签的中文名；窄屏第二个按钮按它写。 */
export const stageTabLabel = (key) => STAGE_TABS.find((tab) => tab.key === key)?.label || ''

export function stageButtonLabel({ mode, pageLabel = '选题箱' } = {}) {
  return mode === 'study' ? '拆解' : pageLabel
}

/** 页面条停在哪一页：它只翻画布，不随对象变（0.12）。没有对象时不显示。 */
export function pageOf(object, deskPage = 'home') {
  if (!object) return ''
  return deskPage || 'home'
}

/**
 * 窄屏第二个按钮里的「那一页」叫什么：
 * 工作台首页按顶栏当前页的名字写（页面表由 pane-mode 的 deskPages 给），稿子/拆解写「成稿」。
 */
export function pageLabelFor({ owner, page, pages = [], fallback = '选题箱' } = {}) {
  return pages.find((item) => item.id === page)?.label || (owner?.kind === 'desk' && !owner.batchRun ? fallback : '成稿')
}

/** 点页面条之后窄屏该看哪一边：画布，而不是对话。 */
export const PAGE_VIEW = { page: 'body', mobile: 'pages' }

/** 回到首页前，把刚才那篇稿子（或那场拆解）放回「最近的对象」，顶栏能点回去。 */
export function recentAfter(recent = [], object, limit = 8) {
  if (!object?.id) return recent
  const row = { id: object.id, title: object.title || '', ...(object.kind ? { kind: object.kind } : {}), ...(object.platform ? { platform: object.platform } : {}) }
  return [row, ...recent.filter((item) => item?.id !== object.id)].slice(0, limit)
}
