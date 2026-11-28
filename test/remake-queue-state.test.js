import test from 'node:test'
import assert from 'node:assert/strict'
import { createVideoTools } from '../src/studios/video/src/video-tools.js'

const platform = 'douyin'
const exec = { agent: { session: { id: 'parent' } } }
function fixture() {
  const draft = { id: 'draft-a', title: '测试', platform, refs: { douyin: { shots: [] } }, plans: {}, remake: {} }
  const active = new Map()
  const host = { version: 100, canAccess: () => true, draft: () => draft, bound: () => draft.id,
    plan: () => draft.plans[platform], savePlan: () => { throw Error('unexpected write') },
    remake: { state: () => ({ remake: draft.remake[platform] }) } }
  const [tool] = createVideoTools({ defineTool: v => v, desk: () => host, pendingAnalysis: (id, p) => active.get(id + ':' + p) })
  return { draft, active, call: async (op = 'state') => JSON.parse(await tool.execute({ op }, exec)) }
}
test('queued and repeated status report original analysis before the project exists', async () => {
  const { active, call } = fixture()
  active.set('draft-a:douyin', { id: 'queued-a' })
  for (let i = 0; i < 2; i++) {
    const state = await call()
    assert.equal(state.stage, 'analysing')
    assert.equal(state.jobId, 'queued-a')
    assert.equal(state.analysisReady, false)
    assert.doesNotMatch(state.next, /先 op=start/)
  }
})
test('queued replacement hides old plan, blocks confirmation and prevents repeat start', async () => {
  const { draft, active, call } = fixture()
  draft.plans.douyin = { shots: [{ source: 'code' }] }
  active.set('draft-a:douyin', { id: 'new' })
  assert.deepEqual((await call()).shots, [])
  assert.equal((await call('final')).error.code, 'ANALYSIS_PENDING')
  assert.equal((await call('start')).jobId, 'new')
})
test('other draft or platform does not supply the current job', async () => {
  const { active, call } = fixture()
  active.set('draft-b:douyin', { id: 'b' })
  active.set('draft-a:xiaohongshu', { id: 'c' })
  assert.equal((await call()).stage, 'no-plan')
})
test('current committed result is readable while its notification is still pending', async () => {
  const { draft, active, call } = fixture()
  active.set('draft-a:douyin', { id: 'done' })
  draft.remake.douyin = { requestId: 'done', analysis: { ready: true } }
  draft.plans.douyin = { shots: [{ source: 'code' }] }
  const state = await call()
  assert.equal(state.stage, 'plan-ready')
  assert.equal(state.shots.length, 1)
})
test('status waits for a persisted job to recover after restart', async t => {
  const { ObjectJobs } = await import('../src/studios/video/src/object-jobs.js')
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const directory = await mkdtemp(join(tmpdir(), 'desk-queue-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const id = 'a'.repeat(64)
  await writeFile(join(directory, id + '.json'), JSON.stringify({ id, kind: 'analysis',
    input: { draftId: 'draft-a', platform }, startedAt: 1, phase: 'queued' }))
  let finish
  const worker = new Promise(resolve => { finish = resolve })
  const jobs = new ObjectJobs(directory, () => worker, async () => {})
  jobs.recovered = jobs.recover()
  const { active, call } = fixture()
  active.set('draft-a:douyin', jobs.pendingAnalysis('draft-a', platform))
  try { assert.equal((await call()).jobId, id) }
  finally { finish({ title: 'done' }); await jobs.recovered; await Promise.all(jobs.work.values()) }
})

test('changed brief, assets, analysis-only flag or requesting parent cannot acknowledge the old order', async () => {
  const {draft}=fixture()
  const input={draftId:draft.id,platform,brief:'15秒',assets:[],creatorOrigin:true}
  const job={id:'original-order',input,sid:'parent'}
  const host={version:100,canAccess:()=>true,draft:()=>draft,bound:()=>draft.id,remake:{}}
  const [tool]=createVideoTools({defineTool:t=>t,desk:()=>host,pendingAnalysis:()=>job})
  const start=async (args={},sid='parent')=>JSON.parse(await tool.execute({op:'start',brief:'15秒',...args},{agent:{session:{id:sid}}}))
  assert.equal((await start()).jobId,job.id)
  for(const [args,sid] of [[{brief:'30秒'}],[{assets:['/other.png']}],[{analysisOnly:true}],[{},'other']]){
    const result=await start(args,sid)
    assert.equal(result.error?.code,'BUSY',JSON.stringify(result))
    assert.equal(result.started,undefined)
  }
})

test('accepted job and persisted requestId before worker startup still report analysing and block stale final', async () => {
  const {draft,active,call}=fixture()
  draft.remake.douyin={requestId:'current'}
  active.set('draft-a:douyin',{id:'current'})
  assert.equal((await call()).stage,'analysing')
  assert.equal((await call()).jobId,'current')
  assert.equal((await call('final')).error.code,'ANALYSIS_PENDING')
})

test('restarting another process with a truncated or malformed sibling recovers complete and pending orders', async t=>{
  const {execFileSync}=await import('node:child_process')
  const {mkdtemp,writeFile,readFile,rm}=await import('node:fs/promises')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const dir=await mkdtemp(join(tmpdir(),'desk-real-restart-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const child=(body)=>execFileSync(process.execPath,['--input-type=module','-e',
    "import {ObjectJobs} from './src/studios/video/src/object-jobs.js';const jobs=new ObjectJobs(process.argv[1],()=>new Promise(()=>{}),async()=>{});"+body,dir],{encoding:'utf8'})
  const ids=JSON.parse(child("const ids=[];for(const draftId of ['one','two'])ids.push((await jobs.start('analysis',draftId,{draftId,platform:'douyin'},'parent')).id);console.log(JSON.stringify(ids))"))
  const done=join(dir,ids[1]+'.json')
  await writeFile(done,JSON.stringify({...JSON.parse(await readFile(done)),outcome:{title:'ready'},delivered:true,phase:'complete'}))
  const broken='a'.repeat(64)+'.json', malformed='b'.repeat(64)+'.json'
  await writeFile(join(dir,broken),'{'); await writeFile(join(dir,malformed),'null')
  const result=JSON.parse(child("const warnings=[]; jobs.onError=e=>warnings.push(e.message);await jobs.recover();console.log(JSON.stringify({pending:(await jobs.pendingAnalysis('one','douyin')).id,complete:(await jobs.latest(j=>j.input.draftId==='two')).phase,warnings}))"))
  assert.equal(result.pending,ids[0])
  assert.equal(result.complete,'complete')
  for(const file of [broken,malformed]) assert.ok(result.warnings.some(w=>w.includes(file)))
  assert.equal(await readFile(join(dir,broken),'utf8'),'{')
})

test('replay of a corrupted persisted id fails explicitly and never acknowledges a nonexistent worker',async t=>{
  const {ObjectJobs,jobKey}=await import('../src/studios/video/src/object-jobs.js')
  const {mkdtemp,writeFile,readFile,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os'),{join}=await import('node:path')
  const dir=await mkdtemp(join(tmpdir(),'desk-corrupt-replay-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const id=jobKey('analysis','one'),file=join(dir,id+'.json')
  await writeFile(file,'{')
  const jobs=new ObjectJobs(dir,()=>assert.fail('no worker'),()=>{});const errors=[];jobs.onError=e=>errors.push(e.code)
  await jobs.recover()
  await assert.rejects(jobs.start('analysis','one',{draftId:'a',platform:'douyin'},'parent'),{code:'CORRUPT_JOB'})
  assert.equal(await jobs.pendingAnalysis('a','douyin'),undefined)
  assert.deepEqual(errors,['CORRUPT_JOB'])
  assert.equal(await readFile(file,'utf8'),'{')
})
