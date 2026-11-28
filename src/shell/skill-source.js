/**
 * 工作台技能接进 DSH 自己的 `/` 菜单（`ctx.inputTriggers`）。
 *
 * 宿主本来就有一个 `/` 菜单：命令插件注册了一个名为 `command` 的来源，列的是宿主命令。
 * 之前工作台另外用 DOM 画了一层自己的菜单，两层各列一拨，用户看到的还是原生的那拨。
 * 现在改成宿主认的来源：只在工作台的对话里出条目，排在原生命令前面，分组名就叫「自媒体工作台」。
 * 选中后把「使用「…」技能来做：」写回输入框，由用户按回车——和右边按钮同一条规矩。
 */
export const SOURCE_NAME = '自媒体工作台'

/** 一项技能变成菜单条目：名字是 /后面的 token，label 是中文名，hint 说来处。 */
export function skillCandidate(item) {
  const name = String(item?.name || '').trim()
  if (!name) return null
  return {
    name,
    label: String(item?.title || name),
    ...(item?.hint ? { description: String(item.hint) } : {}),
    hint: item?.source === 'user' ? '你装的' : '本插件',
    value: name,
  }
}

/** 选了一条：写进输入框的那句话。参数留给用户补。 */
export function pickText(candidate) {
  const title = String(candidate?.label || candidate?.name || '').trim()
  return `使用「${title}」技能来做：`
}

/**
 * @param options.load    () => Promise<[{name,title,hint,source}]>，宿主只读的技能清单
 * @param options.inDesk  (session) => 这段对话是不是工作台的
 */
export function createDeskSkillSource({ load = async () => [], inDesk = () => false } = {}) {
  return {
    trigger: '/',
    name: SOURCE_NAME,
    order: -10,
    showGroupTitle: true,
    async candidates(session) {
      if (!inDesk(session)) return []
      const items = await load().catch(() => [])
      return items.map(skillCandidate).filter(Boolean)
    },
    onPick(pick) {
      // 只把一句话写进输入框，不替用户发。
      return { text: pickText(pick?.candidate), span: pick?.span, continue: false }
    },
  }
}
