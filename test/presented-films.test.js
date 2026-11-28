import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { videoMonitorItems } from '../src/flow.js'
import { PresentedFilms, presentedMovies, receiveMovie, filmInputDigest } from '../src/presented-films.js'

const sid = 'session-local-owner', platform = 'xiaohongshu', slot = 'xiaohongshu:clone'
function turn(number, files, { user = { kind: 'user', rpcId: 'local' }, error = false, card = true, time = Date.now() + 1000 } = {}) {
  const callId = 'present-' + number
  const events = [
    ['turn/start', { turn: number }], ['user/message', { source: user }],
    ['tool/call', { turn: number, name: 'present', callId, arguments: JSON.stringify({ files }) }],
    ...(card ? [['deliverables/presented', { turn: number, callId, files }]] : []),
    ['tool/result', { turn: number, message: { role: 'tool', toolCallId: callId, isError: error } }],
    ['turn/end', { turn: number, reason: { kind: 'completed' } }],
  ]
  return events.map(([type, data], i) => ({ type, data, time: time + i, seq: number * 10 + i }))
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'presented-film-')); t.after(() => rm(root, { recursive: true, force: true }))
  const db = new DeskStore(root), id = (await db.openDraft({ title: '测试', platform })).id
  await db.setSession(id, sid)
  await db.setKind(id, platform, { form: 'video', way: 'clone' })
  async function movie(file, content) {
    const path = join(root, file)
    await writeFile(path, Buffer.concat([Buffer.from([0,0,0,20]), Buffer.from('ftypmp42' + content)]))
    return { path }
  }
  const prior = await movie('第一版.mp4', 'v1')
  await db.attachReference(id, platform, { file: prior.path, role: 'film', name: '第一版' })
  let events = [], reads = 0
  const errors = []
  const host = new PresentedFilms(db, async () => { reads++; return events }, e => errors.push(e))
  const draft = () => db.draft(id), current = async () => (await draft()).videos[slot]
  const scan = async (value, changed = false) => { events = value; await host.observe(await draft(), changed); assert.deepEqual(errors, []) }
  return { db, id, draft, current, movie, scan, host, reads: () => reads, events: value => { events = value } }
}

test('首次开稿从已交付附件恢复多版；老的人工挂片和中间交付均可从历史读取', async t => {
  const f = await fixture(t), old = await f.current(), a = await f.movie('动画版.mp4','v2'), b = await f.movie('工作台版.mp4','v3')
  const time = Date.now() + 1000
  await f.scan([...turn(1,[a],{time}), ...turn(2,[b],{time:time+30})])
  const d = await f.draft(), film = await f.current(), history = videoMonitorItems(d,platform,{}).filter(i=>i.label.startsWith('历史成片'))
  assert.equal(film.version,3); assert.deepEqual(await readFile(film.path),await readFile(b.path)); assert.equal(film.review,true)
  assert.equal(history.length,2); assert.ok(history.some(i=>i.path===old.path))
  assert.deepEqual(await readFile(history.find(i=>i.path!==old.path).path),await readFile(a.path))
  assert.equal(d.remake[platform].production.stage,'review')
})

test('已经打开的稿件在正常 session/event 后自动接片；重复回调和查询只入库一次',async t=>{
  const f=await fixture(t),file=await f.movie('成片.mp4','v2'),events=turn(2,[file]),session={id:sid,header:{}}
  await f.scan([]); await f.scan([]); assert.equal(f.reads(),1)
  f.events(events)
  await f.host.event(session,events[3]);await f.host.event(session,events[4]);await f.host.event(session,events[4])
  const d=await f.draft();await Promise.all([f.host.observe(d,true),f.host.observe(d,true)])
  assert.equal((await f.current()).version,2);assert.equal((await f.draft()).media.filter(m=>m.role==='video').length,2)
})

test('聊天提过路径、用户上传、失败的工具、参考原片、含多个候选均不能替换成片',async t=>{
  const f=await fixture(t),file=await f.movie('参考原片.mp4','ref'),a=await f.movie('方案A.mp4','a'),b=await f.movie('方案B.mp4','b')
  const bad=[...turn(1,[file]),...turn(2,[a,b]),...turn(3,[a],{error:true}),...turn(4,[a],{card:false}),
    {type:'assistant/message',data:{path:a.path}},{type:'user/message',data:{files:[a]}}]
  await f.scan(bad);assert.equal((await f.current()).version,1)
  const good=await f.movie('final.mp4','end');assert.equal(presentedMovies(turn(5,[b,good]),sid)[0].path,good.path)
})

test('远端、委派、改绑和跨稿件投递不会替换当前选择',async t=>{
  const f=await fixture(t),file=await f.movie('最终版.mp4','end'),event=turn(1,[file])
  await f.scan(turn(1,[file],{user:{kind:'user',rpcId:'im:remote'}}))
  f.events(event);const child={id:sid,header:{origin:'subagent'}};await f.host.event(child,event[3]);await f.host.event(child,event[4])
  const alien={id:'another',header:{}};await f.host.event(alien,event[3]);await f.host.event(alien,event[4])
  await f.db.update(s=>s.drafts.push({...s.drafts[0],id:'transferred',sessionId:'else',pastSessions:[{sessionId:sid,movedTo:f.id,at:new Date(event[0].time+1).toISOString()}]}))
  await f.scan(event,true);assert.equal((await f.current()).version,1)
})

test('新的人工作品优先，同内容的再次交付不会增加版本，跨平台重开也不会重收',async t=>{
  const f=await fixture(t),a=await f.movie('电影.mp4','new'),b=await f.movie('改名.mp4','new'),time=Date.now()+1000
  await f.scan(turn(1,[a],{time:time-100000}));assert.equal((await f.current()).version,1)
  const events=[...turn(2,[a],{time}),...turn(3,[b],{time:time+30})]
  await f.scan(events,true);assert.equal((await f.current()).version,2)
  await f.db.update(s=>{s.drafts[0].platform='douyin';s.drafts[0].kinds.douyin={form:'video',way:'clone'}})
  await f.scan(events);assert.equal((await f.draft()).videos['douyin:clone'],undefined)
})

test('已删除、内容不符、符号链接和交付之后被改写的文件不会占用卡片',async t=>{
  const f=await fixture(t),a=await f.movie('未完成.mp4','x'),broken=await f.movie('坏文件.mp4','x')
  await writeFile(broken.path,'not a film');const link=a.path+'.mp4';await symlink(a.path,link)
  const future=new Date(Date.now()+60000);await utimes(a.path,future,future)
  await f.scan([...turn(1,[a]),...turn(2,[broken]),...turn(3,[{path:link}]),...turn(4,[{path:a.path+'missing.mp4'}])])
  assert.equal((await f.current()).version,1)
})

test('只有对话交付也能填上空卡、进入审核，重复开稿不再重读对话', async t => {
  const f = await fixture(t), file = await f.movie('工作台版.mp4', 'only')
  await f.db.update(s => {
    const d = s.drafts[0]
    d.videos = {}
    d.remake = { [platform]: { production: { stage: 'render' } } }
  })
  await f.scan(turn(1, [file]))
  const d = await f.draft(), film = await f.current()
  assert.equal(film.version, 1)
  assert.deepEqual(await readFile(film.path), await readFile(file.path))
  assert.equal(d.remake[platform].production.stage, 'review')
  await f.scan([])
  assert.equal(f.reads(), 1)
})

test('多平台存稿的无归属旧附件不串台，当前平台实时交付仍会到卡', async t => {
  const f = await fixture(t), file = await f.movie('最终版.mp4', 'bound')
  await f.db.update(s => { s.drafts[0].kinds.douyin = { form: 'video', way: 'talk' } })
  const events = turn(3, [file]), session = { id: sid, header: {} }
  await f.scan(events)
  assert.equal((await f.current()).version, 1)
  await f.host.event(session, events[3])
  await f.host.event(session, events[4])
  assert.equal((await f.current()).version, 2)
  assert.equal((await f.draft()).videos['douyin:talk'], undefined)
})

test('后台任务的原生收件箱和成功记录接续到同一稿；失败、伪造、取消及换任务均不会接片', async t => {
  const f = await fixture(t), file = await f.movie('桌面版.mp4', 'real')
  const jobId = 'bash-1234567890abcdef', time = Date.now() + 1000
  const job = { jobId, owner: sid, kind: 'bash', toolCall: { callId: 'render' } }
  const note = { id: 'notice-1', role: 'user', source: { kind: 'tool-jobs', form: 'notice' },
    content: [{ type: 'text', text: 'background job ' + jobId + ' finished' }] }
  const first = turn(1, [], { time }), last = turn(2, [file], { time: time + 50 })
  const events = [first[0], first[1], { type: 'tool/call', data: { turn: 1, name: 'bash', callId: 'render' } },
    { type: 'job/registered', data: job }, first.at(-1),
    { type: 'job/settled', data: { ...job, status: 'completed', producerReported: true, cause: 'producer' } },
    { type: 'agent/inbox/spliced', data: { inserted: [note] } }, last[0], { type: 'user/message', data: note }, ...last.slice(2)]
  for (const type of ['agent/inbox/spliced', 'job/registered', 'job/settled'])
    assert.equal(presentedMovies(events.filter(e => e.type !== type), sid).length, 0)
  for (const override of [{ owner: 'elsewhere' }, { status: 'failed' }, { producerReported: false }])
    assert.equal(presentedMovies(events.map(e => e.type === 'job/settled' ? { ...e, data: { ...e.data, ...override } } : e), sid).length, 0)
  assert.equal(presentedMovies(events.map(e => e === first.at(-1) ? { ...e, data: { turn: 1, reason: { kind: 'cancelled' } } } : e), sid).length, 0)
  const renewed = [...events.slice(0, 5), ...turn(8, [], { time: time + 20 }), ...events.slice(5)]
  assert.equal(presentedMovies(renewed, sid).length, 0)
  await f.scan(events)
  assert.deepEqual(await readFile((await f.current()).path), await readFile(file.path))
})

test('同稿本机派出的独立剪辑仅凭已完成子会话的原生最终附件回填，重开仍是新版且旧版在历史', async t => {
  const f = await fixture(t), before = await f.current(), file = await f.movie('最终成片.mp4','new-material')
  const childId = 'native-edit', name = 'video-editor', start = Date.now() + 100, callId = 'delegate'
  const source = {kind:'subagent-settled',form:'notice',senderSessionId:childId,stopReason:'completed'}
  const notice = {role:'user',id:'receipt',source}
  function parent(user = {kind:'user',rpcId:'local'}) {
    return [
      ['turn/start',{turn:1}],['user/message',{role:'user',source:user}],
      ['user/message',{role:'user',source:{kind:'runtime-context',form:'snapshot',sections:[{name:'creator-desk:progress',
        text:JSON.stringify({draft:f.id,session:sid,platform,filmWay:"clone",version:0,narrationRegistered:false,filmVersion:before.version || 1})}]}}],
      ['tool/call',{turn:1,name:'subagent',callId,arguments:JSON.stringify({name})}],
      ['subagent/catalog',{childId,name,mode:'continuable',childCreatedAt:start+40}],
      ['tool/result',{turn:1,message:{role:'tool',toolCallId:callId,isError:false},meta:{kind:'activation',name}}],
      ['turn/end',{turn:1,reason:{kind:'completed'}}],
      ['agent/inbox/spliced',{inserted:[notice]}],['turn/start',{turn:2}],['user/message',notice],
    ].map(([type,data],seq)=>({type,data,seq,time:start+seq*10}))
  }
  const childEvents = turn(1,[file],{time:start+50,user:{kind:'user'}})
  let child = {header:{origin:'subagent',parentSession:sid},events:childEvents}
  let events = parent()
  const host = new PresentedFilms(f.db,async()=>events,e=>{throw e},async()=>child)
  const read = async () => host.observe(await f.draft(),true)
  events = parent({kind:'user',rpcId:'im:other'}); await read()
  events = parent().filter(e=>e.type!=='agent/inbox/spliced'); await read()
  events = parent(); child = {...child,header:{origin:'subagent',parentSession:'other'}}; await read()
  child = {...child,header:{origin:'subagent',parentSession:sid},events:childEvents.slice(0,-1)}; await read()
  assert.equal((await f.current()).path,before.path)
  child.events = childEvents
  events = parent().map(event => event.type === 'user/message' && event.data.source?.kind === 'runtime-context'
    ? {...event,data:{...event.data,source:{...event.data.source,sections:[]}}} : event)
  await read()
  assert.equal((await f.current()).path,before.path)
  events = parent()
  await f.db.newSession(f.id,'same-draft-new-session')
  await f.db.setKind(f.id,'douyin',{form:'video',way:'talk'})
  await host.event({id:sid,header:{}},events.at(-1))
  const updated = await f.current()
  assert.notEqual(updated.path,before.path)
  assert.deepEqual(await readFile(updated.path),await readFile(file.path))
  await read()
  assert.equal((await f.current()).version,2)
  assert.ok((await f.draft()).media.some(row=>row.role==='video' && row.path===before.path))
})


test('派单后改了伴奏，晚到的独立剪辑留在历史，当前影片不被替换', async t => {
  const f = await fixture(t), before = await f.current(), file = await f.movie('迟到的最终成片.mp4','stale')
  const base = filmInputDigest(await f.draft(),platform)
  await f.db.update(state => { state.drafts[0].remake = {[platform]:{audio:{bgm:{file:'/new/伴奏.wav'}}}} })
  assert.notEqual(filmInputDigest(await f.draft(),platform),base)
  const card = {sessionId:sid, seq:100, startedAt:Date.now(), time:Date.now()+200, edit:{input:base}, path:file.path,name:'迟到的最终成片.mp4'}
  await receiveMovie(f.db,f.id,platform,'clone',card)
  assert.equal((await f.current()).path,before.path)
  const entry = (await f.draft()).media.find(row=>row.source===card.name)
  assert.deepEqual(await readFile(entry.path), await readFile(file.path))
})
