/**
 * 原生输入框上的 `/` 菜单 —— 纯逻辑，不碰 DOM，方便在 node 里测。
 *
 * 输入框是宿主的（Lexical contenteditable），只能在它上面挂一层菜单：
 * 这里管「现在该不该显示、显示哪几条、按下去了补全成什么、回车要不要拦」，
 * 画在哪里、怎么把字写回去由 composer-slash.jsx 和 native-input.js 负责。
 */

/** 整段只有 `/名字`（还没有空格）时才弹菜单。 */
const QUERY = /^\/([^\s]*)$/
/** `/名字 参数`：整段命令，参数可以带换行。 */
const COMMAND = /^\/([^\s]+)\s*([\s\S]*)$/

export function slashQuery(text) {
  const match = String(text ?? '').match(QUERY)
  return match ? match[1] : null
}

/** 按技能名字前缀过滤；大小写不敏感，空查询给全部。 */
export function filterSlashItems(items, query) {
  const prefix = String(query ?? '').toLowerCase()
  return (Array.isArray(items) ? items : []).filter((item) => {
    const name = String(item?.name ?? '')
    return name !== '' && name.toLowerCase().startsWith(prefix)
  })
}

/** 上下键循环；空列表永远是 0。 */
export function nextIndex(index, length, step) {
  const total = Number.isInteger(length) && length > 0 ? length : 0
  if (total === 0) return 0
  if (!Number.isInteger(index) || index < 0 || index >= total) return 0
  return (index + step + total) % total
}

export function parseSlashCommand(text) {
  const match = String(text ?? '').match(COMMAND)
  if (!match) return null
  return { name: match[1], args: match[2].trim() }
}

const isComposing = (event) => Boolean(
  event?.isComposing
  || event?.keyCode === 229
  || event?.nativeEvent?.isComposing
  || event?.nativeEvent?.keyCode === 229,
)

const plainEnter = (event) => event?.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !isComposing(event)

/**
 * 知流那种调用（11-23 对齐）：整段是 `/名字 参数`、名字对得上工作台的技能时，
 * 换成「使用「…」技能来做：参数」再发。对不上返回 null，按普通文字发。
 */
export function convertSlashCommand(text, items) {
  const command = parseSlashCommand(text)
  if (!command) return null
  const item = (Array.isArray(items) ? items : []).find((entry) => entry?.name === command.name)
  if (!item) return null
  return { item, args: command.args, prompt: promptForSlash(item, command.args) }
}

/** 选中技能后发给 agent 的那句话。中文名优先，参数为空时给一句通用的开始。 */
export function promptForSlash(item, args) {
  const title = String(item?.title || item?.name || '').trim()
  const detail = String(args ?? '').trim() || '按这个技能的流程开始。'
  return `使用「${title}」技能来做：${detail}`
}

/**
 * @param options.items - [{name, title, hint}]，来自宿主的只读 skills op。
 * @param options.applyText - (text) => void，把整段字写回原生输入框（末尾、聚焦）。
 * @param options.send - async (promptText, { item, command }) => void，真正发出去。
 * @param options.notify - (level, text) => void，发送失败时给输入框一条可读提示。
 * @param options.onState - 菜单状态变化时回调 { open, index, items }，React 用它重画。
 * @param options.onCommand - (text) => boolean：菜单没开时按回车，整段是 /名字 参数 就交给它；吃掉回车返回 true。
 */
export function createSlashController(options = {}) {
  const { items = [], applyText = () => {}, send = async () => {}, notify = () => {}, onState = () => {} } = options
  let open = false
  let query = null
  let index = 0
  let dismissed = null
  let sending = false
  let inflight = Promise.resolve()

  const list = () => (open ? filterSlashItems(items, query ?? '') : [])
  const view = () => {
    const shown = list()
    const at = shown.length ? Math.max(0, Math.min(index, shown.length - 1)) : 0
    return { open: open && shown.length > 0, index: at, items: shown }
  }
  const publish = () => onState(view())
  const prevent = (event) => { event?.preventDefault?.() }

  /** 输入框内容每次变化都过一遍：决定菜单开不开、选中项是否还合法。 */
  function sync(text) {
    const next = slashQuery(text)
    query = next
    if (next === null) {
      open = false
      index = 0
      dismissed = null
    } else {
      const shown = filterSlashItems(items, next)
      open = shown.length > 0 && dismissed !== next
      index = open ? Math.min(index, shown.length - 1) : 0
    }
    publish()
    return view()
  }

  function close(dismiss = true) {
    if (dismiss && query !== null) dismissed = query
    open = false
    index = 0
    publish()
  }

  /** 鼠标移到某一项：只改高亮，不写输入框。 */
  function point(at) {
    const shown = list()
    if (!shown.length) return false
    index = Math.max(0, Math.min(at, shown.length - 1))
    publish()
    return true
  }

  function choose(at = index) {
    const shown = list()
    if (!shown.length) return false
    const item = shown[Math.max(0, Math.min(at, shown.length - 1))]
    open = false
    index = 0
    dismissed = null
    query = null
    applyText(`/${item.name} `)
    publish()
    return true
  }

  async function deliver(item, command, original) {
    if (sending) return
    sending = true
    open = false
    publish()
    applyText('')
    try {
      await send(promptForSlash(item, command.args), { item, command })
    } catch (error) {
      applyText(original)
      notify('error', error?.message || '发送失败，请再试一次。')
    } finally {
      sending = false
    }
  }

  /**
   * 捕获阶段调用。true 表示已经处理：调用方要 preventDefault + 停掉宿主的事件。
   * 普通文字、未知命令、Shift+Enter、输入法组合中一律返回 false。
   */
  function keydown(event, text) {
    const shown = list()
    const key = event?.key
    // 菜单没开、整段是 `/名字 参数`：交给 onCommand（对齐知流：回车换成一句 prompt 直接发）。
    if (!open && plainEnter(event) && typeof options.onCommand === 'function' && options.onCommand(text)) {
      prevent(event)
      return true
    }
    if (open && shown.length) {
      if (key === 'ArrowDown') {
        prevent(event)
        index = nextIndex(index, shown.length, 1)
        publish()
        return true
      }
      if (key === 'ArrowUp') {
        prevent(event)
        index = nextIndex(index, shown.length, -1)
        publish()
        return true
      }
      if (key === 'Escape') {
        prevent(event)
        close()
        return true
      }
      if (key === 'Tab' || plainEnter(event)) {
        prevent(event)
        choose()
        return true
      }
    }
    if (!plainEnter(event)) return false
    const command = parseSlashCommand(text)
    if (!command) return false
    const item = items.find((entry) => String(entry?.name) === command.name)
    if (!item) return false
    prevent(event)
    inflight = deliver(item, command, String(text ?? ''))
    return true
  }

  return {
    view,
    sync,
    keydown,
    point,
    choose,
    close,
    positions: () => list(),
    idle: () => inflight,
  }
}
