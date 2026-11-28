/**
 * 打开工作台、打开首页会话时，宿主不替用户说第一句：
 * 会话空着就空着，agent 不该先想一轮。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import * as week from '../src/week.js'
import { NO_AUTO_OPEN, deskGuide } from '../src/tools.js'
import { onceOpen, openHome } from '../src/week-open.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFile(join(root, path), 'utf8')

/** 打开首页用到的那几样换成假货；形状照真货来：assistant() 存在就复用，openSession 带回 owner。 */
function deskFakes({ drafts = [], talked = false, sessionId = 'session-home' } = {}) {
  const calls = []
  // 会话里的消息；说话就是往里加一条。
  const said = talked ? [{ role: 'user', text: '早，今天写点什么' }] : []
  const desk = {
    load: async () => ({ drafts }),
    // DeskStore.assistant()：已经有一份首页助理就复用，不再建。
    assistant: async () => {
      calls.push(['assistant'])
      const existing = drafts.find((x) => x.kind === 'desk' && !x.batchRun)
      if (existing) return existing
      const made = { id: 'home-new', kind: 'desk', title: '助理' }
      drafts.push(made)
      return made
    },
  }
  const dockSessions = {
    settled: async (id) => { calls.push(['settled', id]) },
    blank: async (id) => { calls.push(['blank', id]); return !talked },
    prompt: async (id, text) => { calls.push(['prompt', id, text]); said.push({ id, text }) },
  }
  // host.openSession 真实返回 { sessionId, owner, kickoff? }：openHome 只是透传。
  const openSession = async (input) => {
    calls.push(['open', input.id])
    return { sessionId, owner: { id: input.id, kind: 'desk', title: '助理' }, kickoff: false }
  }
  const recoverFilms = () => { calls.push(['recover']); return Promise.resolve({ attached: [] }) }
  return { calls, said, desk, dockSessions, openSession, recoverFilms }
}

test('week.js 不再导出开场问题', () => {
  assert.ok(!Object.hasOwn(week, 'openingQuestion'))
  assert.ok(!Object.keys(week).some((name) => /^opening/i.test(name)))
})

test('空会话打开首页：助理草稿、打开会话、后台取成片都在，但不发开场问题', async () => {
  const f = deskFakes({ drafts: [{ id: 'home', kind: 'desk', title: '助理' }] })
  const opened = await openHome(f)
  assert.equal(opened.sessionId, 'session-home')
  assert.deepEqual(opened.owner, { id: 'home', kind: 'desk', title: '助理' }, 'openHome 原样带回 owner，草稿恢复才拿得到 id')
  assert.equal(opened.kickoff, false, '只是打开，不是开场')
  assert.equal(f.said.length, 0, '会话里没有多出一句话')
  assert.ok(!f.calls.some(([what]) => what === 'prompt'))
  assert.ok(f.calls.some(([what, id]) => what === 'open' && id === 'home'), '打开了首页助理的会话')
  assert.ok(f.calls.some(([what, id]) => what === 'settled' && id === 'session-home'), '等会话改好名、挂上工具')
  assert.ok(f.calls.some(([what]) => what === 'recover'), '后台照旧接回成片')
  assert.ok(!f.calls.some(([what]) => what === 'assistant'), '已有首页草稿就不再建新的')
})

test('还没有首页草稿时建一份再打开，也不发开场问题', async () => {
  // 样本选题用的 desk 会话不是首页助理，要另建。
  const f = deskFakes({ drafts: [{ id: 'batch', kind: 'desk', batchRun: true }] })
  await openHome(f)
  assert.ok(f.calls.some(([what]) => what === 'assistant'), '建了首页助理草稿')
  assert.ok(f.calls.some(([what, id]) => what === 'open' && id === 'home-new'))
  assert.equal(f.said.length, 0)
})

test('多次打开不重复：第二次 openHome 复用同一份助理草稿', async () => {
  const f = deskFakes({ drafts: [] })
  const first = await openHome(f)
  const second = await openHome(f)
  assert.equal(f.calls.filter(([what]) => what === 'assistant').length, 1, '助理只建一次')
  assert.equal(first.owner.id, second.owner.id, '两次拿到的是同一份草稿')
  assert.deepEqual(f.calls.filter(([what]) => what === 'open').map(([, id]) => id), ['home-new', 'home-new'], '两次打开的都是这一段')
})

test('已经说过话的会话再打开也不会被追加消息', async () => {
  const f = deskFakes({ drafts: [{ id: 'home', kind: 'desk', title: '助理' }], talked: true })
  await openHome(f)
  assert.deepEqual(f.said, [{ role: 'user', text: '早，今天写点什么' }], '已有的对话原样不动')
  assert.ok(!f.calls.some(([what]) => what === 'prompt'))
})

test('两个窗口同时点开首页：只开一次，后到的拿同一个结果', async () => {
  const f = deskFakes({ drafts: [{ id: 'home', kind: 'desk', title: '助理' }] })
  let runs = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const open = onceOpen(async () => {
    runs += 1
    await gate
    return openHome(f)
  })
  const a = open(), b = open()
  release()
  const [first, second] = await Promise.all([a, b])
  assert.equal(runs, 1, '同一个打开只跑一次')
  assert.equal(first, second, '第二个拿的是同一个结果')
  assert.equal(f.calls.filter(([what]) => what === 'open').length, 1, '只打开了一段会话')
  const again = await open()
  assert.equal(runs, 2, '做完之后再点会重新开')
  assert.equal(again.sessionId, 'session-home')
})

test('首页提示词逐字留着「不要自己开口」，日期和待办仍是资料', () => {
  const guide = deskGuide({ kind: 'desk' }, {}, { date: '11 月 18 日 周三', waiting: [{ text: '《冷萃》成片好了' }] })
  assert.match(guide, /不要自己开口/, '阻止模型主动开口的那一句还在')
  assert.match(guide, new RegExp(NO_AUTO_OPEN), '常量与提示词逐字一致')
  assert.doesNotMatch(guide, /主动开场|今天有哪些事|今天没有要你处理的/)
  assert.match(guide, /今天是11 月 18 日 周三/)
  assert.match(guide, /《冷萃》成片好了/)
})

test('宿主 week-open 只打开会话，不再往会话里发提示词', async () => {
  const host = await read('src/host.js')
  const start = host.indexOf("case 'week-open':")
  const end = host.indexOf("case 'assistant':", start)
  assert.ok(start >= 0 && end > start, 'week-open 还在')
  const block = host.slice(start, end)
  assert.match(block, /openHome\(/)
  assert.match(block, /onceOpen\(/, '两个窗口同时点，只开一次')
  assert.doesNotMatch(block, /\.prompt\(/)
  assert.doesNotMatch(block, /openingQuestion/)
  assert.doesNotMatch(host, /openingQuestion/, '宿主不再导入开场问题')
})

test('源码里没有留下会自动开口的开场问题', async () => {
  for (const file of ['src/week.js', 'src/host.js', 'src/tools.js']) {
    const text = await read(file)
    assert.doesNotMatch(text, /今天有哪些事/, file)
    assert.doesNotMatch(text, /openingQuestion/, file)
  }
  assert.doesNotMatch(await read('src/tools.js'), /主动开场/)
})
