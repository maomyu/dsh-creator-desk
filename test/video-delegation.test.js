import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { filmOf, videoMonitorItems } from '../src/flow.js'
import { VideoDelegations } from '../src/video-delegation.js'

async function scenario(t) {
  const directory = await mkdtemp(join(tmpdir(), 'video-agent-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const desk = new DeskStore(directory), platform = 'xiaohongshu', sessionId = 'session-parent'
  async function draft(title, sid) {
    const d = await desk.openDraft({ title, platform })
    await desk.setSession(d.id, sid)
    await desk.setKind(d.id, platform, { form: 'video', way: 'clone' })
    return d.id
  }
  const id = await draft('稿件 A', sessionId), second = await draft('稿件 B', 'other')
  async function movie(name) {
    const file = join(directory, name + '.mp4')
    await writeFile(file, Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypmp42' + name)]))
    return file
  }
  const before = await movie('旧片'), file = await movie('工作台版')
  await desk.attachReference(id, platform, { role: 'film', file: before })
  const calls = [], children = new Map()
  const host = { getProvider: () => true, resolveMaxDepth: () => 1,
    async startActivation(spec) { calls.push(spec); return { result: new Promise(() => {}) } } }
  const options = { desk, host: () => host, resolveFile: async path => ({ path, name: basename(path) }),
    readChild: async childId => children.get(childId), report: error => assert.fail(error.message) }
  const api = new VideoDelegations(options), parent = { session: { id: sessionId, header: {} } }
  const run = (path = file, callId = 'dispatch-1') => api.dispatch({ file: path }, { agent: parent, callId, signal: new AbortController().signal })
  const job = async childId => (await desk.draft(id)).videoDelegations.find(j => j.childId === childId)
  function present(childId, path = file, parentSession = sessionId, error = false) {
    const callId = 'present-1', turn = 1
    const events = [
      ['turn/start', { turn }], ['tool/call', { turn, name: 'present', callId }],
      ['deliverables/presented', { turn, callId, files: [{ path }] }],
      ['tool/result', { turn, message: { role: 'tool', toolCallId: callId, isError: error } }],
      ['turn/end', { turn, reason: { kind: 'completed' } }],
    ].map(([type, data], seq) => ({ type, data, seq, time: Date.now() + seq }))
    children.set(childId, { header: { origin: 'subagent', parentSession }, events })
  }
  return { desk, id, second, platform, file, before, movie, api, calls, children, options, run, job, present }
}

test('主稿派发给 native spawn，切换到 B 后成功交付 A，留下原成片', async t => {
  const s = await scenario(t), { childId } = await s.run()
  assert.equal(s.calls[0].provider, 'spawn'); assert.equal(s.calls[0].parent.session.id, 'session-parent')
  await s.desk.draftView(s.second); s.present(childId)
  await s.api.settle(await s.job(childId), true)
  const a = await s.desk.draft(s.id); assert.deepEqual(await readFile(filmOf(a, s.platform).path), await readFile(s.file))
  assert.equal(filmOf(await s.desk.draft(s.second), s.platform), null)
  const old = videoMonitorItems(a, s.platform, {}).find(m => m.label.startsWith('历史成片'))
  assert.deepEqual(await readFile(old.path), await readFile(s.before))
  assert.equal((await s.job(childId)).status, 'delivered')
})

test('重复派发、同时接收并冷恢复均不会多建版本', async t => {
  const s = await scenario(t), [a,b] = await Promise.all([s.run(),s.run()])
  assert.equal(a.childId,b.childId);assert.equal(s.calls.length,1);s.present(a.childId)
  const job=await s.job(a.childId), cold=new VideoDelegations(s.options)
  await Promise.all([cold.settle(job,true),s.api.settle(job,true)])
  await cold.settle(job,true)
  assert.equal(filmOf(await s.desk.draft(s.id),s.platform).version,2)
  assert.equal((await s.job(a.childId)).status,'delivered')
})

test('不同稿的子 Agent、错误的文件及失败回执均不能替换原片', async t => {
  const s=await scenario(t)
  for(const [call,path,parent,error] of [['wrong-parent',s.file,'other',false],['different-file',s.before,'session-parent',false],['tool-error',s.file,'session-parent',true]]){
    const {childId}=await s.run(s.file,call);s.present(childId,path,parent,error)
    await s.api.settle(await s.job(childId),true)
    assert.equal((await s.job(childId)).status,'failed')
  }
  assert.equal(filmOf(await s.desk.draft(s.id),s.platform).version,1)
})

test('晚到成片作为历史，保留后发任务采用的当前成片', async t => {
  const s=await scenario(t), first=await s.run(), newer=await s.movie('新版'), next=await s.run(newer,'next-call')
  s.present(next.childId,newer);await s.api.settle(await s.job(next.childId),true)
  s.present(first.childId);await s.api.settle(await s.job(first.childId),true)
  const d=await s.desk.draft(s.id);assert.equal((await s.job(first.childId)).status,'history')
  assert.deepEqual(await readFile(filmOf(d,s.platform).path),await readFile(newer))
  assert.equal(videoMonitorItems(d,s.platform,{}).filter(m=>m.label.startsWith('历史成片')).length,2)
})

test('派单后文件字节变化或主会话改绑会拒收，保持上一版可用',async t=>{
  const s=await scenario(t), old=await s.run()
  await writeFile(s.file,await readFile(s.before));s.present(old.childId)
  await s.api.settle(await s.job(old.childId),true);assert.equal((await s.job(old.childId)).status,'failed')
  const next=await s.run(s.file,'other-call');await s.desk.setSession(s.id,'rebound');s.present(next.childId)
  await s.api.settle(await s.job(next.childId),true);assert.equal((await s.job(next.childId)).status,'failed')
  assert.equal(filmOf(await s.desk.draft(s.id),s.platform).version,1)
})
