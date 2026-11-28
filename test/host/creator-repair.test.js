import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { Session } from '@deepseek-ai/dsh-session'
import { ToolResultPruner } from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import CreatorDesk from '../../src/host.js'
import { installStageSkills } from '../../src/stage-skills.js'
import { draftContext } from '../../src/desk-instructions.js'
import { createVideoTools } from '../../src/studios/video/src/video-tools.js'
import { ObjectJobs } from '../../src/studios/video/src/object-jobs.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const skill={name:'dshdesk-video-assets',content:'existing film '.repeat(800),provider:'fixture'}
function gate(scope,session){
  const hooks=new Map(), agent={session}
  const ctx=Object.create(scope || null)
  Object.defineProperty(ctx,'on',{value:(name,fn)=>hooks.set(name,fn)})
  if(!scope)ctx.skills={get:async()=>skill}
  installStageSkills(ctx,()=>true,'/desk')
  const middleware=hooks.get('tools/execute')
  return {agent,load:()=>middleware({agent,name:'skill',arguments:{name:skill.name}},async()=>({value:skill})),
    step:()=>hooks.get('agent/pre-step')({agent},async()=>({kind:'enter'})),
    dispatch:()=>middleware({agent,name:'desk_delegate_video',arguments:{file:'existing.mp4'}},async()=>({accepted:true}))}
}
test('creator can read the working directory from an independent Cordis provider after loading a skill',async()=>{
  const root=new Context()
  const provider=root.plugin({apply(ctx){
    for(const n of new Set([...CreatorDesk.inject,'workingDirectory']))ctx.provide(n,n==='workingDirectory'?{ensure:()=>'/desk'}:n==='skills'?{get:async()=>skill}:{})
  }})
  await provider
  let scope
  await root.plugin({inject:CreatorDesk.inject,apply(ctx){scope=ctx}})
  const g=gate(scope,new Session('creator'))
  await g.load();await g.step()
  assert.deepEqual(await g.dispatch(),{accepted:true})
})
for(const rewrite of ['prune','summary'])test('native session '+rewrite+' replaces visible skill content and requires another read',async()=>{
  const session=new Session('long-session'),g=gate(null,session)
  const meter={estimateMessage:()=>10,measure:s=>({nodes:s.surface.nodes.map(seq=>({seq,heuristicTokens:2000,tokens:2000}))})}
  session.append('turn/start',{turn:1})
  const loaded=await g.load()
  const call=session.append('assistant/message',{turn:1,step:1,message:{role:'assistant',content:[{type:'tool-call',id:'read',name:'skill',arguments:{name:skill.name}}]}},{surfaceOp:'append'})
  const node=session.append('tool/result',{turn:1,step:1,message:{role:'tool',source:{callId:'read',name:'skill'},content:[{type:'text',text:loaded.value.content}]}},{surfaceOp:'append'})
  session.append('step/end',{turn:1,step:1})
  await g.step()
  assert.equal((await g.dispatch()).accepted,true)
  if(rewrite==='prune'){
    const pruner=Object.create(ToolResultPruner.prototype)
    Object.assign(pruner,{config:{thresholdChars:120,headChars:12,tailChars:12},ctx:{tokenMeter:meter}})
    assert.equal(pruner.pruneSession(session).pruned.length,1)
  }else{
    await BasicCompactionEngine.prototype.compactRegion.call({regionDependencies:()=>({meter,summarize:async()=>({summary:'已处理素材。',provider:'fixture',model:'fixture'})})},call.seq,node.seq,g.agent)
  }
  assert.ok(!session.surface.nodes.includes(node.seq))
  assert.equal((await g.dispatch()).error?.code,'WORKBENCH_SKILL_REQUIRED')
  await g.load();await g.step();assert.equal((await g.dispatch()).accepted,true)
})
test('one accepted native order has the same id in video state and both creator preview reads before draft writeback',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'desk-queued-preview-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const jobs=new ObjectJobs(dir,()=>new Promise(()=>{}),async()=>{})
  const d={id:'a',platform:'douyin',kinds:{douyin:{form:'video',way:'clone'}},plans:{douyin:{shots:[{},{}]}},remake:{douyin:{requestId:'old',analysis:{ready:true}}}}
  const job=await jobs.start('analysis','new',{draftId:d.id,platform:d.platform},'parent')
  const pending=(id,p)=>jobs.pendingAnalysis(id,p)
  const desk={draftView:()=>structuredClone(d),draft:()=>d,bound:()=>d.id,version:100,canAccess:()=>true,remake:{}}
  const making={stems:()=>({stems:[],tasks:[]}),referenceState:()=>null,video:()=>({pendingRemakeAnalysis:pending})}
  const host={desk,making,ctx:{invocation:{peer:{principal:{kind:'owner'}}}}}
  const [tool]=createVideoTools({defineTool:v=>v,desk:()=>desk,pendingAnalysis:pending})
  const exec={agent:{session:{id:'parent'}}}
  const state=JSON.parse(await tool.execute({op:'state'},exec))
  assert.equal(state.jobId,job.id)
  for(const compact of [true,false]){
    const result=await CreatorDesk.prototype.request.call(host,{op:'draft',id:'a',previewAudio:true,previewOnly:compact})
    const row=result.preview?.collaboration?.find(r=>r.key==='analysis:0')
    assert.equal(row?.tasks[0].id,state.jobId)
    assert.equal(row.tasks[0].state,'已提交分析')
  }
  assert.equal(d.remake.douyin.requestId,'old')
})
test('resumed owner prompt includes registered voice, image and separation orders for this platform',()=>{
  const draft={id:'d',platform:'douyin',voiceProduction:{'douyin:voice':{platform:'douyin',state:'running'},foreign:{platform:'xiaohongshu',state:'done'}},
    imageProduction:{image:{platform:'douyin',role:'cover',slots:[0],state:'running',done:1,total:2}},
    previewStems:{platform:'douyin',tasks:[{id:'split',sourceRole:'take',status:'running'}],tracks:[]}}
  const tasks=JSON.parse(draftContext(draft,'parent').split('\n').at(-1)).tasks
  assert.deepEqual(tasks.map(j=>j.task).sort(),['douyin:voice','image','split'])
  assert.ok(tasks.every(j=>j.state && j.specialist))
})

test('simultaneous unequal starts cannot both claim a draft before the durable file is linked',async t=>{
  const {ObjectJobs}=await import('../../src/studios/video/src/object-jobs.js')
  const {queueAnalysis}=await import('../../src/studios/video/src/native-video.js')
  const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path')
  const dir=await mkdtemp(join(tmpdir(),'desk-admission-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const host={objectJobs:new ObjectJobs(dir,()=>new Promise(()=>{}),async()=>{})}
  const input={draftId:'a',platform:'douyin',brief:'15秒',assets:[]}
  const call=(brief,sid='parent')=>queueAnalysis(host,{...input,brief},sid,brief)
  const pair=await Promise.allSettled([call('15秒'),call('30秒')])
  assert.equal(pair.filter(x=>x.status==='fulfilled').length,1)
  assert.equal(pair.find(x=>x.reason)?.reason.code,'BUSY')
  const same=await call('15秒')
  assert.equal(same.id,pair[0].value.id)
  await assert.rejects(call('15秒','other'),{code:'BUSY'})
})

test('unreadable native job directory leaves registered film playable in compact and full previews',async()=>{
  const jobs=new ObjectJobs('/dev/null',()=>{},()=>{})
  jobs.recovered=jobs.recover()
  await assert.rejects(jobs.recovered,{code:'ENOTDIR'})
  const d={id:'a',platform:'douyin',kinds:{douyin:{form:'video',way:'clone'}},videos:{'douyin:clone':{path:'/existing.mp4'}},
    remake:{douyin:{requestId:'old',analysis:{ready:true}}},plans:{douyin:{shots:[{}]}}}
  const warnings=[]
  const making={stems:()=>({stems:[],tasks:[]}),referenceState:()=>null,video:()=>({pendingRemakeAnalysis:(id,p)=>jobs.pendingAnalysis(id,p)})}
  const host={desk:{draftView:()=>structuredClone(d)},making,ctx:{logger:{warn:(...args)=>warnings.push(args)},invocation:{peer:{principal:{kind:'owner'}}}}}
  for(const previewOnly of [true,false]){
    const result=await CreatorDesk.prototype.request.call(host,{op:'draft',id:'a',previewAudio:true,previewOnly})
    assert.match(result.preview?.media?.final || '',/existing.mp4/)
    assert.equal(result.preview.analysisStatusUnavailable,true)
    assert.ok(result.preview.collaboration.find(r=>r.key==='analysis:0').production)
  }
  assert.ok(warnings.some(w=>w.includes('ENOTDIR')))
})

test('a reference-only draft distinguishes an unreadable analysis queue from no assigned work',async()=>{
  const jobs=new ObjectJobs('/dev/null',()=>{},()=>{})
  jobs.recovered=jobs.recover();await assert.rejects(jobs.recovered,{code:'ENOTDIR'})
  const d={id:'a',platform:'douyin',kinds:{douyin:{form:'video',way:'clone'}},refs:{douyin:{video:'/bound.mp4',shots:[]}}}
  const host={desk:{draftView:()=>structuredClone(d)},
    making:{stems:()=>({stems:[]}),referenceState:()=>null,video:()=>({pendingRemakeAnalysis:(id,p)=>jobs.pendingAnalysis(id,p)})},
    ctx:{logger:{warn(){}},invocation:{peer:{principal:{kind:'owner'}}}}}
  for(const previewOnly of [true,false]){
    const result=await CreatorDesk.prototype.request.call(host,{op:'draft',id:'a',previewAudio:true,previewOnly})
    assert.equal(result.preview?.analysisStatusUnavailable,true)
    assert.equal(result.preview.form,'video')
    assert.equal(result.preview.collaboration[0].tasks.length,0)
    assert.equal(result.preview.collaboration[0].production,'视频项目暂时打不开。')
  }
})
