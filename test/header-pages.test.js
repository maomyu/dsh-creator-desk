import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { DeskStore } from '../src/desk.js'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: { resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), contents: `export { WorkbenchHeader } from './shell/header.jsx'` },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react'],
})
const module = { exports: {} }
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module, module.exports, require)
const { WorkbenchHeader } = module.exports
const h = React.createElement
const text = (node) => JSON.stringify(node.toJSON())
globalThis.document ??= { addEventListener() {}, removeEventListener() {} }

function deskConfig(log) {
  return {
    id: 'media-desk', name: '自媒体工作台', accent: 'desk', home: () => log.push('home'),
    objects: () => [], status: () => '方案中',
    pages: () => [['home', '本周'], ['inbox', '选题箱'], ['write', '成稿'], ['cal', '排期'], ['review', '复盘']].map(([id, label]) => ({ id, label, count: id === 'inbox' ? 3 : 0 })),
    page: (object) => object.page || (object.home ? 'home' : 'write'),
    openPage: (id) => log.push('page:' + id),
    newChat: async (object) => log.push('new:' + object.id),
    pastChats: async () => [{ sessionId: 's-old', title: '改标题', detail: '11/18 · 3 轮' }],
    openChat: (object, sid) => log.push('switch:' + object.id + ':' + sid),
  }
}

test('5a 第 3 项：页面条五页，当前页高亮，点一页切过去；打开稿子时旁边显示稿子名和状态', () => {
  const log = []
  const home = create(h(WorkbenchHeader, { config: deskConfig(log), workbenches: [], object: { id: 'desk-1', kind: 'desk', title: '本周', home: true } }))
  const pages = home.root.findByProps({ className: 'wb-pages' }).findAllByType('button')
  assert.deepEqual(pages.map(b => b.children[0]), ['本周', '选题箱', '成稿', '排期', '复盘'])
  assert.equal(pages[0].props['aria-current'], 'page')
  assert.doesNotMatch(text(home), /wb-status/, '首页不显示对象和状态')
  act(() => pages[1].props.onClick())
  assert.deepEqual(log, ['page:inbox'])
  const draft = create(h(WorkbenchHeader, { config: deskConfig(log), workbenches: [], object: { id: 'draft-1', kind: 'draft', title: '下班后 30 秒复习法' } }))
  assert.equal(draft.root.findByProps({ className: 'wb-pages' }).findAllByType('button')[2].props['aria-current'], 'page', '稿子归在「成稿」下')
  assert.match(text(draft), /下班后 30 秒复习法/)
  assert.match(text(draft), /方案中/)
})

test('首页和稿件的顶部只提供工作台和业务页面导航', () => {
  const log = []
  const config = deskConfig(log)
  for (const object of [{ id: 'desk-1', kind: 'desk', title: '本周', home: true }, { id: 'draft-1', kind: 'draft', title: '稿子' }]) {
    const row = create(h(WorkbenchHeader, { workbenches: [config], config, object }))
    assert.doesNotMatch(text(row), /wb-newchat|wb-past-trigger|wb-object-switch|以前的对话/)
    assert.equal(row.root.findAllByType('button').length, 6)
    act(() => row.root.findByProps({ className: 'wb-brand' }).props.onClick({ currentTarget: null }))
    act(() => row.root.findByProps({ 'aria-label': '切换工作台' }).findByType('button').props.onClick())
  }
  assert.deepEqual(log, ['home', 'home'])
})

test('对话工作台标题不复制当前稿名、状态或成果区页签', () => {
  const config = { ...deskConfig([]), headOnly: true }
  const header = create(h(WorkbenchHeader, { config, object: { id: 'draft-1', title: '我的稿件' } }))
  assert.match(text(header), /自媒体工作台/)
  assert.doesNotMatch(text(header), /我的稿件|方案中|wb-pages|wb-menu/)
  assert.equal(header.root.findAllByType('button').length, 0)
})

test('新对话、切回以前的对话：旧会话留着且仍归这篇；切换幂等；不属于这篇的会话拒绝', async () => {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-5a-')))
  const idea = await desk.addIdea({ text: '复习法' })
  const d = await desk.openDraft({ ideaId: idea.id })
  await desk.setSession(d.id, 's1')
  await desk.newSession(d.id, 's2')
  let x = await desk.draft(d.id)
  assert.equal(x.sessionId, 's2')
  assert.deepEqual(x.pastSessions.map(p => p.sessionId), ['s1'])
  assert.equal(desk.sessionOwner('s1'), d.id, '旧会话的工具和说明照常挂上')
  assert.equal(desk.sessionOwner('s2'), d.id)
  let o = await desk.overview()
  assert.equal(o.sessions.s2.fresh, true, '新开的对话还没说话：右侧先空着')
  await desk.clearFresh(d.id, 's2')
  assert.equal((await desk.overview()).sessions.s2.fresh, undefined, '开口后不再挡着成稿')
  await desk.switchSession(d.id, 's1')
  x = await desk.draft(d.id)
  assert.equal(x.sessionId, 's1')
  assert.deepEqual(x.pastSessions.map(p => p.sessionId), ['s2'])
  await desk.switchSession(d.id, 's1')
  assert.deepEqual((await desk.draft(d.id)).pastSessions.map(p => p.sessionId), ['s2'])
  await assert.rejects(desk.switchSession(d.id, 'not-mine'), /不属于这篇/)
  o = await desk.overview()
  assert.equal(o.sessions.s1.past, undefined)
  assert.equal(o.sessions.s2.past, true)
  assert.equal(o.sessions.s2.fresh, undefined, '以前的对话不算新对话')
})

test('超过二十次换对话仍保留早期会话的项目归属，供归档和恢复', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-archive-'))
  const desk = new DeskStore(directory)
  const draft = await desk.openDraft({ title: '长期创作', platform: 'xiaohongshu' })
  await desk.setSession(draft.id, 'first')
  for (let i = 1; i <= 22; i += 1) await desk.newSession(draft.id, `chat-${i}`)
  const reopened = new DeskStore(directory)
  assert.ok((await reopened.draft(draft.id)).pastSessions.some(item => item.sessionId === 'first'))
  assert.equal(reopened.sessionOwner('first'), draft.id)
  await reopened.switchSession(draft.id, 'first')
  assert.equal((await reopened.draft(draft.id)).sessionId, 'first')
})
