import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { historyIndex } from '../src/session-progress.js'
import { stageSchedule, stageTopics } from '../src/stage/desk-model.js'
import { SessionHub } from '../src/session-hub.js'
import { hasPanelMessage, summarizeEvents } from '../src/panel.js'

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'creator-read-state-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return new DeskStore(dir)
}

test('shared reads detach results and invalidate for another writer, replacement, and deletion', async t => {
  const desk = await workspace(t)
  const draft = await desk.openDraft({ title: '第一稿' })
  await desk.setSession(draft.id, 'session-a')
  const [view, second] = await Promise.all([desk.draftView(draft.id), desk.draft(draft.id)])
  view.kinds.other = {}
  assert.equal(second.kinds.other, undefined)
  assert.equal((await desk.draft(draft.id)).kinds.other, undefined)
  const state = await desk.load()
  state.drafts[0].sessionId = 'session-b'
  state.drafts[0].title = '第二稿'
  const path = join(desk.directory, 'desk.json')
  const next = join(desk.directory, 'replace.json')
  await writeFile(next, JSON.stringify(state))
  await rename(next, path)
  assert.equal((await desk.draft(draft.id)).title, '第二稿')
  assert.equal(desk.sessionOwner('session-a'), '')
  assert.equal(desk.sessionOwner('session-b'), draft.id)
  assert.equal(await desk.readSessionOwner('session-b'), draft.id)
  await writeFile(path, '{')
  await assert.rejects(desk.overview(), SyntaxError)
  await rm(path)
  assert.deepEqual((await desk.overview()).sessions, {})
  assert.equal(await desk.readSessionOwner('session-b'), '')
})

test('stage and history queries retain legacy page results without transferring other drafts’ media and shots', async t => {
  const desk = await workspace(t)
  const d = await desk.openDraft({ title: '跨页回显' })
  await desk.setSession(d.id, 'desk-work')
  await desk.saveVersion(d.id, 'xiaohongshu', { form: 'note', title: '图文版本', body: '图文正文' })
  await desk.saveVersion(d.id, 'wechat', { form: 'article', title: '长文版本', markdown: '长文正文的内容需要超过二十个字才能在工作台成功保存下来。' })
  await desk.setFinal(d.id, 'wechat', true)
  const now = new Date('2026-11-26T12:00:00')
  await desk.schedule({ draftId: d.id, platform: 'wechat', at: now.toISOString() })
  await desk.update(state => {
    state.drafts[0].plans.douyin = { shots: [{ visual: 'full storyboard' }] }
    state.drafts[0].refs.douyin = { path: '/project/private/reference.mov' }
  })
  const [full, stage, history] = await Promise.all([desk.overview(), desk.overview('stage'), desk.overview('history')])
  assert.equal(stage.drafts[0].plans, undefined)
  assert.equal(stage.drafts[0].refs, undefined)
  assert.ok(full.drafts[0].refs.douyin.path)
  assert.deepEqual(stageSchedule(stage, now), stageSchedule(full, now))
  assert.deepEqual(stageTopics(stage), stageTopics(full))
  assert.deepEqual(history, historyIndex(full))
  assert.deepEqual(stage.sessions, full.sessions)
  assert.deepEqual(await desk.findSummaries({ query: '长文' }), [await desk.summary(d.id)])
})

test('a completed first turn no longer rewrites the workspace on subsequent tool steps', async t => {
  const desk = await workspace(t)
  const d = await desk.openDraft({ title: '持续制作' })
  await desk.newSession(d.id, 'turn-1')
  assert.equal((await desk.clearFresh(d.id, 'turn-1')).freshSession, '')
  const path = join(desk.directory, 'desk.json')
  const before = await stat(path, {bigint: true})
  await desk.clearFresh(d.id, 'turn-1')
  const after = await stat(path, {bigint: true})
  assert.deepEqual([after.ino, after.mtimeNs], [before.ino, before.mtimeNs])
})

test('checking history membership reads only metadata and ignores subagents', async () => {
  const probe = id => SessionHub.prototype.exists.call({ctx:{
    sessions:{get: () => undefined},
    sessionPersistence:{stat: async key => ({ gone: undefined, good:{header:{}}, child:{header:{origin:'subagent'}} })[key]},
    sessionController:{resolveAgent: () => assert.fail('opened a history journal')}
  }}, id)
  assert.equal(await probe('good'), true)
  assert.equal(await probe('child'), false)
  assert.equal(await probe('gone'), false)
})

test('silent-chat check matches displayed messages, skips tool result parsing, and stops at the first message', () => {
  const events = [
    {type:'user/message',data:{source:{kind:'system'},content:[{type:'text',text:'context'}]}},
    {type:'assistant/message',data:{message:{content:[{type:'reasoning',text:'thinking'}]}}},
    {type:'user/message',data:{source:{kind:'user'},content:[{type:'image'}]}},
    {type:'assistant/message',data:{message:{content:[{type:'text',text:'First visible message'}]}}},
  ]
  for (let count=0; count<=events.length; count++) {
    const prefix = events.slice(0,count)
    assert.equal(hasPanelMessage(prefix), summarizeEvents(prefix).messages.some(m => m.role === 'user' || m.role === 'assistant'))
  }
  assert.equal(hasPanelMessage([...events,{get type(){throw new Error('late event was visited')}}]), true)
})

test('background monitoring selects one actual job across forms, legacy jobs, and different projects', async t => {
  const desk = await workspace(t)
  const first = await desk.openDraft({ title: '监看项目一' })
  const second = await desk.openDraft({ title: '监看项目二' })
  await desk.update(state => {
    const d = state.drafts.find(d => d.id === first.id)
    d.platform = 'douyin'
    d.kinds = { douyin:{ form:'video', way:'talk' }, xiaohongshu:{ form:'video', way:'clone' } }
    d.jobs = { douyin:{studio:'talking-head',project:'/jobs/talk'}, 'xiaohongshu:clone':{studio:'hypit', way:'clone', project:'/jobs/render', production:true} }
    d.refs.douyin = { userNote:'reference-only' }
  })
  assert.deepEqual(await desk.draftMonitor(first.id), {id:first.id,platform:'douyin',monitor:{project:'/jobs/talk'}})
  assert.deepEqual(await desk.draftMonitor(first.id,'xiaohongshu'), {id:first.id,platform:'xiaohongshu',monitor:{project:'/jobs/render'}})
  assert.deepEqual(await desk.draftMonitor(first.id,'wechat'), {id:first.id,platform:'wechat',monitor:null})
  assert.equal((await desk.draftMonitor(second.id)).monitor,null)
  await desk.update(state => {
    const d = state.drafts.find(d => d.id === first.id)
    d.refs.xiaohongshu = {video:'/input/reference.mp4'}
    d.remake = {xiaohongshu:{workflow:'managed'}}
  })
  assert.equal((await desk.draftMonitor(first.id,'xiaohongshu')).monitor, null)
  assert.equal((await desk.draftMonitor(first.id)).monitor.project, '/jobs/talk')
  await desk.update(state => {
    const d = state.drafts.find(d => d.id === first.id)
    d.remake = {xiaohongshu:{ project:'/jobs/render', at:'2026-11-26T02:00:00Z' }}
    d.jobs['xiaohongshu:clone'].production = false
    d.jobs['xiaohongshu:clone'].at = '2026-11-25T00:00:00Z'
  })
  assert.equal((await desk.draftMonitor(first.id,'xiaohongshu')).monitor,null)
  await assert.rejects(desk.draftMonitor('missing'),{code:'NOT_FOUND'})
})
