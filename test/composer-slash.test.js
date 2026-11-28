/**
 * 输入框的 `/` 菜单：过滤、上下循环、Enter/Tab 补全、Escape 关闭、
 * 普通文字不受影响，`/名字 参数` 发送前换成完整提示。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  convertSlashCommand,
  createSlashController,
  filterSlashItems,
  nextIndex,
  parseSlashCommand,
  promptForSlash,
  slashQuery,
} from '../src/shell/composer-slash.js'

const ITEMS = [
  { name: 'dshdesk-draft', title: '开稿和找稿', hint: '开稿、找稿、读稿' },
  { name: 'dshdesk-look', title: '定画风', hint: '定图文和封面的画风' },
  { name: 'dshdesk-final', title: '定稿', hint: '记下这一版字定了' },
]

function setup({ items = ITEMS, fail = null } = {}) {
  const applied = []
  const sent = []
  const notices = []
  const states = []
  const controller = createSlashController({
    items,
    applyText: (text) => applied.push(text),
    send: async (prompt) => {
      sent.push(prompt)
      if (fail) throw new Error(fail)
    },
    notify: (level, text) => notices.push({ level, text }),
    onState: (state) => states.push(state),
  })
  return { controller, applied, sent, notices, states }
}

const press = (key, extra = {}) => ({ key, preventDefault() { this.defaultPrevented = true }, ...extra })

test('输入 / 开头按技能名字前缀过滤，大小写无关，空格后不是菜单', () => {
  assert.equal(slashQuery('/'), '')
  assert.equal(slashQuery('/ds'), 'ds')
  assert.equal(slashQuery('/定画风'), '定画风')
  assert.equal(slashQuery('/dshdesk-look '), null, '带空格就是参数，不再弹菜单')
  assert.equal(slashQuery('你好 /ds'), null, '不是整段以 / 开头就不算')
  assert.deepEqual(filterSlashItems(ITEMS, '').map((item) => item.name), ITEMS.map((item) => item.name))
  assert.deepEqual(filterSlashItems(ITEMS, 'dshdesk-d').map((item) => item.name), ['dshdesk-draft'])
  assert.deepEqual(filterSlashItems(ITEMS, 'DSH').map((item) => item.name), ITEMS.map((item) => item.name))
  assert.deepEqual(filterSlashItems(ITEMS, '定'), [], '只按名字前缀过滤，不按中文名')
})

test('↑↓ 在条目间循环，越界回到另一端', () => {
  assert.equal(nextIndex(0, 3, 1), 1)
  assert.equal(nextIndex(2, 3, 1), 0)
  assert.equal(nextIndex(0, 3, -1), 2)
  assert.equal(nextIndex(1, 1, 1), 0)
  assert.equal(nextIndex(0, 0, 1), 0)
  assert.equal(nextIndex(-1, 3, 1), 0)
  assert.equal(nextIndex(9, 3, 1), 0)
})

test('菜单打开时 Enter / Tab 选中并补全成 /名字 ，光标交给输入框末尾', () => {
  const { controller, applied, states } = setup()
  controller.sync('/ds')
  assert.deepEqual(controller.view().items.map((item) => item.name), ITEMS.map((item) => item.name))
  assert.equal(controller.view().open, true)

  const down = press('ArrowDown')
  assert.equal(controller.keydown(down, '/ds'), true)
  assert.equal(down.defaultPrevented, true, '方向键不能再移动光标')
  assert.equal(controller.view().index, 1)

  const enter = press('Enter')
  assert.equal(controller.keydown(enter, '/ds'), true)
  assert.equal(enter.defaultPrevented, true, 'Enter 不能发给宿主')
  assert.deepEqual(applied, ['/dshdesk-look '])
  assert.equal(controller.view().open, false)
  assert.equal(states.at(-1).open, false)

  controller.sync('/dshdesk-f')
  assert.equal(controller.view().items[0].name, 'dshdesk-final')
  const tab = press('Tab')
  assert.equal(controller.keydown(tab, '/dshdesk-f'), true)
  assert.deepEqual(applied, ['/dshdesk-look ', '/dshdesk-final '])
})

test('Escape 关闭菜单，同一个查询不再自动弹出；改了字再弹', () => {
  const { controller } = setup()
  controller.sync('/ds')
  assert.equal(controller.view().open, true)
  const escape = press('Escape')
  assert.equal(controller.keydown(escape, '/ds'), true)
  assert.equal(escape.defaultPrevented, true)
  assert.equal(controller.view().open, false)
  controller.sync('/ds')
  assert.equal(controller.view().open, false, '没改字就保持关闭')
  controller.sync('/dsh')
  assert.equal(controller.view().open, true, '改了查询重新打开')
})

test('没有条目时不弹菜单、不拦截按键', () => {
  const { controller } = setup({ items: [] })
  controller.sync('/')
  assert.equal(controller.view().open, false)
  const enter = press('Enter')
  assert.equal(controller.keydown(enter, '/'), false)
  assert.equal(enter.defaultPrevented, undefined)
  assert.equal(controller.view().items.length, 0)
})

test('普通文字、未知命令、Shift+Enter、输入法组合中都不受影响', () => {
  const { controller, applied, sent } = setup()
  controller.sync('')
  for (const [text, extra] of [
    ['帮我写一篇', {}],
    ['/unknown 参数', {}],
    ['/dshdesk-look 参数', { shiftKey: true }],
    ['/dshdesk-look 参数', { isComposing: true }],
    ['/dshdesk-look 参数', { keyCode: 229 }],
  ]) {
    const event = press('Enter', extra)
    assert.equal(controller.keydown(event, text), false, text)
    assert.equal(event.defaultPrevented, undefined, text)
  }
  assert.deepEqual(sent, [])
  assert.deepEqual(applied, [])
})

test('/名字 参数 在发送时换成「使用「中文名」技能来做：参数」', async () => {
  const { controller, applied, sent } = setup()
  controller.sync('/dshdesk-look 暖色杂志风，带纸张纹理')
  const event = press('Enter')
  assert.equal(controller.keydown(event, '/dshdesk-look 暖色杂志风，带纸张纹理'), true)
  assert.equal(event.defaultPrevented, true, '必须挡住宿主原样发送')
  await controller.idle()
  assert.deepEqual(sent, ['使用「定画风」技能来做：暖色杂志风，带纸张纹理'])
  assert.deepEqual(applied, [''], '发出去以后清空输入框')
})

test('参数为空时给一句通用的开始指令，并用技能名兜底标题', async () => {
  assert.equal(promptForSlash(ITEMS[1], ''), '使用「定画风」技能来做：按这个技能的流程开始。')
  assert.equal(promptForSlash({ name: 'x' }, '做一个'), '使用「x」技能来做：做一个')
  assert.deepEqual(parseSlashCommand('/dshdesk-look  暖色  '), { name: 'dshdesk-look', args: '暖色' })
  const { controller, sent } = setup()
  controller.keydown(press('Enter'), '/dshdesk-final')
  await controller.idle()
  assert.deepEqual(sent, ['使用「定稿」技能来做：按这个技能的流程开始。'])
})

test('发送失败把原文放回输入框并给出可读错误', async () => {
  const { controller, applied, notices } = setup({ fail: '连接断了' })
  controller.keydown(press('Enter'), '/dshdesk-look 暖色')
  await controller.idle()
  assert.deepEqual(applied, ['', '/dshdesk-look 暖色'])
  assert.deepEqual(notices, [{ level: 'error', text: '连接断了' }])
})

test('连按两次 Enter 只发一次', async () => {
  const { controller, sent } = setup()
  controller.keydown(press('Enter'), '/dshdesk-look 暖色')
  controller.keydown(press('Enter'), '/dshdesk-look 暖色')
  await controller.idle()
  assert.equal(sent.length, 1)
})

test('知流那种调用：/名字 参数 在发送前换成「使用「…」技能来做：参数」', () => {
  const items = [{ name: 'dshdesk-draft', title: '开稿和找稿' }]
  const hit = convertSlashCommand('/dshdesk-draft 军队文职冲刺班', items)
  assert.equal(hit.prompt, '使用「开稿和找稿」技能来做：军队文职冲刺班')
  assert.equal(hit.args, '军队文职冲刺班')
  assert.equal(convertSlashCommand('/dshdesk-draft', items).prompt, '使用「开稿和找稿」技能来做：按这个技能的流程开始。')
  assert.equal(convertSlashCommand('/nope 参数', items), null, '对不上就按普通文字发')
  assert.equal(convertSlashCommand('随便说一句', items), null)
})

test('菜单没开时按回车：整段是工作台的命令就交给 onCommand，吃掉回车', () => {
  const sent = []
  const live = createSlashController({
    items: [],
    onCommand: (text) => { if (text.startsWith('/dshdesk-')) { sent.push(text); return true } return false },
  })
  const prevent = { prevented: false, preventDefault() { this.prevented = true } }
  assert.equal(live.keydown({ key: 'Enter', shiftKey: false, preventDefault: prevent.preventDefault.bind(prevent) }, '/dshdesk-draft 坐满'), true)
  assert.deepEqual(sent, ['/dshdesk-draft 坐满'])
  assert.equal(prevent.prevented, true, '不再让宿主自己发')
  assert.equal(live.keydown({ key: 'Enter', shiftKey: false, preventDefault() {} }, '普通一句'), false)
})
