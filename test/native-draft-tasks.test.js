import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeDraftTaskRows } from '../src/native-draft-tasks.js'
import { draftCollaboration } from '../src/stage/draft-collaboration.js'

const progress = (draft, session, platform) => ({type:'user/message',data:{role:'user',source:{
  kind:'runtime-context',form:'snapshot',sections:[{name:'creator-desk:progress',
    text:'当前稿件记录\n' + JSON.stringify({draft,session,platform})}]}}})

test('原稿的独立剪辑派单和原生结束通知进入协作卡，切稿和重复读取不会串单', async () => {
  const createdAt = Date.parse('2026-11-27T15:34:00Z')
  const catalog = (childId, label, time) => ({ type: 'subagent/catalog',
    data: { version: 3, childId, childCreatedAt: time, mode: 'continuable', name: 'video-editor', label } })
  const events = [catalog('forked', '继承', createdAt + 1), progress('draft-A','A','xiaohongshu'), catalog('old', '旧稿', createdAt - 1),
    catalog('delivery', '交付旧片', createdAt + 100), catalog('editor', '独立剪辑本次成片', createdAt + 200)]
  const reads = []
  const session = { id: 'A', header: { id: 'A' }, inheritedEventCount: 1,
    get seq() { return events.length }, snapshotEvents(from) { reads.push(from); return events.slice(from) } }
  const ctx = { sessions: { get: id => id === 'A' ? session : undefined } }
  const draft = { id: 'draft-A', sessionId: 'A', platform: 'xiaohongshu', createdAt: new Date(createdAt).toISOString(),
    videoDelegations: [{ childId:'delivery', platform:'xiaohongshu', status:'delivered', startedAt:createdAt + 100 }] }
  async function rows() {
    return [...draftCollaboration(draft, draft.platform, path => path), ...await nativeDraftTaskRows(ctx, draft, draft.platform)]
  }
  let current = await rows()
  assert.deepEqual(current.flatMap(row => row.tasks.map(task => task.id)), ['delivery','editor'])
  assert.equal(current.at(-1).tasks[0].state, '已派单')
  assert.equal(current.at(-1).tasks[0].name, '独立剪辑本次成片')
  assert.deepEqual(await nativeDraftTaskRows(ctx, { ...draft, sessionId:'B' }, 'xiaohongshu'), [])
  assert.deepEqual(await nativeDraftTaskRows(ctx, draft, 'douyin'), [])
  const child = { header: {origin:'subagent', parentSession:'A'}, seq:200,
    snapshotEvents(start, end) { assert.deepEqual([start, end], [168, 200]); return [{type:'tool/call', data:{name:'read_image'}}] } }
  ctx.sessions.get = id => id === 'A' ? session : id === 'editor' ? child : undefined
  assert.equal((await rows()).at(-1).tasks[0].state,'已接单，查看画面')
  ctx.sessions.get = id => id === 'A' ? session : undefined
  events.push({type:'user/message', data:{role:'user', source:{kind:'subagent-settled', form:'notice',
    senderSessionId:'editor', stopReason:'completed'}}})
  current = await rows()
  assert.equal(current.at(-1).tasks[0].state, '子任务已结束')
  assert.deepEqual(reads, [1, 5])
})

test('同一稿新建对话或改平台后仍显示稿级任务，排除已移交会话；重开后读取子会话真实终态', async () => {
  const event = {type:'subagent/catalog', data:{childId:'editor', childCreatedAt:1500, name:'video-editor', label:'独立剪辑'}}
  const session = (id, events, header={}) => ({id, header, seq:events.length,
    snapshotEvents:(from, end) => events.slice(from,end)})
  const owned = session('A', [progress('D','A','xiaohongshu'),event])
  const B = session('B', [])
  const stopped = session('editor', [{type:'turn/end',data:{reason:{kind:'interrupted'}}}],
    {origin:'subagent',parentSession:'A'})
  const moved = session('moved', [{...event,data:{...event.data,childId:'unrelated'}}])
  const records = {A:owned,B,editor:stopped,moved}
  const reads=[]
  const ctx = {sessions:{get:()=>undefined},get:()=>({inspectSession:async (id, fn)=>{
    reads.push(id); return records[id] && fn(records[id])
  }})}
  const draft = {id:'D', sessionId:'B', platform:'douyin', createdAt:new Date(1000).toISOString(),
    pastSessions:[{sessionId:'A'},{sessionId:'moved',movedTo:'E'}]}
  for (const current of ['xiaohongshu','douyin']) {
    draft.platform = current
    const rows = await nativeDraftTaskRows(ctx,draft,'xiaohongshu')
    assert.deepEqual(await nativeDraftTaskRows(ctx,draft,'douyin'),[])
    assert.deepEqual(rows.map(row=>row.tasks[0].id),['editor'])
    assert.equal(rows[0].tasks[0].state,'子任务已停止')
  }
  assert.ok(!reads.includes('moved'))
})
