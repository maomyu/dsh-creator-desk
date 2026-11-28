import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceProgress, directoryActivity, conversationRows, createConversationProgress, hasUnfinishedQuote, historyIndex, indexedRows, summarizeProgress } from '../src/session-progress.js'

test('恢复报价只认原对话中同稿同平台的未完成原生工具回执', () => {
  const owner = { draftId: 'draft', platform: 'douyin', since: 100 }
  const human = { type: 'user/message', data: { source: { kind: 'user' } } }
  const call = { type: 'tool/call', data: { callId: 'a', name: 'video_build', arguments: '{"op":"quote"}' } }
  const reply = (data = {}, time = 102) => ({ type: 'tool/result', time, data: { message: { toolCallId: 'a', content: [
    { type: 'text', text: JSON.stringify({ ok: true, draftId: 'draft', platform: 'douyin', stage: 'preparing', ...data }) },
  ] } } })
  const completed = { type: 'turn/end', data: { reason: { kind: 'completed' } } }
  const valid = [human, call, reply(), completed]
  assert.equal(hasUnfinishedQuote(valid, owner), true)
  assert.equal(hasUnfinishedQuote([human, call, reply({}, 99)], owner), false)
  assert.equal(hasUnfinishedQuote([human, reply()], owner), false)
  assert.equal(hasUnfinishedQuote([human, call, reply({ platform: 'xiaohongshu' })], owner), false)
  assert.equal(hasUnfinishedQuote([...valid, reply({ stage: 'quoted' })], owner), false)
  assert.equal(hasUnfinishedQuote([...valid, human], owner), false)
  assert.equal(hasUnfinishedQuote([...valid, { type: 'turn/end', data: { reason: { kind: 'aborted' } } }], owner), false)
})

const message = (time, text, rpcId, kind = 'user') => ({
  time, type: 'user/message', data: { source: { kind, rpcId }, content: [{ type: 'text', text }] },
})

test('only conversation and task progress advances recency, including after native context events', () => {
  const events = [
    message(100, '帮我修改这篇', 'input-1'),
    message(110, 'native context', undefined, 'time-context'),
    { time: 120, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '完成了' }] } } },
    { time: 130, type: 'turn/end' },
    message(200, 'internal notice', 'dsh-wb:v1:other'),
    { time: 220, type: 'turn/end' },
    { time: 250, type: 'session/title' },
  ]
  assert.deepEqual(summarizeProgress(events), { title: '帮我修改这篇', turns: 1, activityAt: 130 })
  events.push({ time: 300, type: 'job/settled', data: { jobId: 'export-1' } })
  assert.equal(summarizeProgress(events).activityAt, 300)
  events.push(message(320, '状态更新\n工作台回执 {}', 'dsh-wb:v1:video:one'))
  assert.deepEqual(summarizeProgress(events), { title: '帮我修改这篇', turns: 1, activityAt: 320 })
  assert.equal(summarizeProgress([{ time: 400, type: 'permission/preset' }]).activityAt, 0)
})

test('conversation rows follow real progress without reading the same cold journal again', async () => {
  const retained = new Map([
    ['active', { revision: '1', events: [message(800, '推进项目', 'input-2')] }],
    ['blank', { revision: '1', events: [] }],
  ])
  let reads = 0
  const getProgress = createConversationProgress({ sessionPersistence: {
    stat: async id => retained.get(id),
    open: async id => ({ read: async () => { reads++; return retained.get(id) }, close: async () => {} }),
  } })
  const overview = {
    drafts: [{ id: 'older', updatedAt: new Date(300).toISOString() }, { id: 'other', updatedAt: new Date(600).toISOString() }],
    studies: [],
    sessions: { active: { id: 'older' }, blank: { id: 'older' }, archived: { id: 'other', archived: true } },
  }
  const rows = await conversationRows(overview, getProgress)
  assert.deepEqual(rows.map(row => [row.sessionId, row.title, row.activityAt, row.blank]), [
    ['active', '推进项目', 800, false],
    ['blank', '空白对话', 0, true],
  ])
  await getProgress('active')
  await getProgress('blank')
  assert.equal(reads, 2)
  retained.set('active', { revision: '2', events: [...retained.get('active').events, message(1000, '继续', 'input-3')] })
  assert.equal((await conversationRows(overview, getProgress))[0].activityAt, 1000)
  assert.equal(reads, 3)
})

test('saved artifacts remain reachable without a duplicate project row or another blank chat', async () => {
  const rows = await conversationRows({
    drafts: [
      { id: 'with-history', sessionId: 'empty-current', title: '成稿 A', hasVersion: true, updatedAt: new Date(700).toISOString() },
      { id: 'older-file', title: '已有成稿', ready: [{}], updatedAt: new Date(650).toISOString() },
      { id: 'unused', title: '占位' },
    ],
    studies: [],
    sessions: {
      'empty-current': { id: 'with-history' },
      'original': { id: 'with-history' },
      'archived': { id: 'desk', title: '助理', archived: true },
    },
  }, async id => ({
    'empty-current': { activityAt: 0 },
    original: { title: '这一段写的稿子', activityAt: 400 },
    archived: { title: '先收起来', activityAt: 500 },
  })[id])
  assert.deepEqual(rows.map(row => [row.sessionId, row.activityAt]), [
    ['original', 700], ['saved:older-file', 650], ['archived', 500], ['empty-current', 0],
  ])
  assert.equal(rows[1].virtual, true)
  assert.equal(rows[2].archived, true)
  assert.equal(rows[3].blank, true)
})

test('首屏只使用轻量索引与 DSH 摘要，慢历史后到，归档和最新进度仍按同一会话合并', async () => {
  const overview = { drafts:[{id:'draft',title:'工作台成稿',form:'video',media:[{path:'private-file'}]}], studies:[],
    sessions:{old:{id:'draft',title:'成稿'}, fresh:{id:'desk',title:'助理'}, unknown:{id:'other',title:'早期记录'}} }
  const index = historyIndex(overview)
  assert.ok(!JSON.stringify(index).includes('private-file'))
  const native = {old:{displayTitle:'先前的对话',updatedAt:40},fresh:{blank:true}}
  const first = indexedRows(index,native)
  assert.equal(first[0].title,'先前的对话')
  assert.equal(first.find(r=>r.sessionId==='unknown').blank,false)
  assert.equal(first.find(r=>r.sessionId==='fresh').blank,true)
  let finish
  const gate = new Promise(resolve => {finish=resolve})
  let live=0, max=0
  const scan=conversationRows(overview, async sid=>{
    ++live; max=Math.max(max,live); await gate; --live
    return {title:sid, turns:1, activityAt:sid==='fresh'?160:20}
  })
  assert.equal(first[0].sessionId,'old')
  finish()
  const enriched=await scan
  assert.equal(enriched[0].sessionId,'fresh')
  assert.ok(max<=2)
  index.sessions.old.archived=true
  index.sessions.new={id:'new-draft',title:'新的对话'}
  delete index.sessions.unknown
  const current=indexedRows(index,{},enriched)
  assert.equal(current[0].activityAt,160)
  assert.equal(current.find(row=>row.sessionId==='old').archived,true)
  assert.ok(current.find(row=>row.sessionId==='new'))
  assert.ok(!current.find(row=>row.sessionId==='unknown'))
})

test('冷历史只有显式打开目录才读，关闭后停止派发，重开只读尚未完成和已变化的会话', async () => {
  let authorized = true
  const calls=[], accepted=[], requests=[]
  const stamps={a:1,b:1,c:1}
  const history=directoryActivity({ids:()=>Object.keys(stamps), stamp:id=>stamps[id], active:()=>authorized,
    load:id=>{ calls.push(id); return new Promise(resolve=>requests.push(resolve)) }, accept:id=>accepted.push(id)})
  const turn=()=>new Promise(resolve=>setImmediate(resolve))
  await history.refresh()
  assert.deepEqual(calls, [])
  const first=history.show(true)
  await turn()
  assert.deepEqual(calls,['a'])
  assert.equal(history.refresh(), first)
  requests.shift()({turns:1});await turn()
  assert.deepEqual(calls,['a','b'])
  history.show(false);authorized=false;requests.shift()({turns:1});await first
  assert.deepEqual(accepted,['a'])
  assert.deepEqual(calls,['a','b'])
  authorized=true
  const second=history.show(true);await turn()
  assert.deepEqual(calls,['a','b','b'])
  requests.shift()({turns:1});await turn();requests.shift()({turns:1});await second
  await history.refresh()
  assert.deepEqual(calls,['a','b','b','c'])
  stamps.a++
  const updated=history.refresh();await turn();assert.equal(calls.at(-1),'a')
  requests.shift()({turns:2});await updated
})

test('本机 DSH 的最新对话事件不用打开目录即可改变挂绳排序，保留已读标题与归档状态', () => {
  const first=message(120,'新镜头方案','visible')
  const reply={type:'assistant/message',time:170,data:{message:{content:[{type:'text',text:'文字已就位'}]}}}
  const state=advanceProgress(advanceProgress(undefined,[{event:first}]),[{event:reply}])
  assert.equal(state.title, '新镜头方案')
  assert.equal(state.activityAt, 170)
  const index={objects:[],sessions:{a:{id:'one'},b:{id:'two',archived:true}}}
  const rows=indexedRows(index,{a:{updatedAt:110},b:{updatedAt:190}},[
    {sessionId:'a',title:state.title,activityAt:state.activityAt},
    {sessionId:'b',title:'之前校正的真实标题',activityAt:70},
  ])
  assert.deepEqual(rows.map(r=>[r.sessionId,r.title,r.activityAt,r.archived]),[
    ['b','之前校正的真实标题',190,true],['a','新镜头方案',170,false],
  ])
})
