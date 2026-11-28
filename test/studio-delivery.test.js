import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DeskStore } from '../src/desk.js'
import { professionalView } from '../src/desk-instructions.js'
import { narrationUsable } from '../src/narration.js'
import { bodyKey, versionMark } from '../src/flow.js'
import { studios } from '../src/studio-delivery.js'
import { VideoDelegations } from '../src/video-delegation.js'
import { finalPreview } from '../src/stage/final-preview.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS6UAAAAASUVORK5CYII=', 'base64')
const wav = Buffer.alloc(1644)
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24)
wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(1600, 40)

async function fixture(t, key) {
  const root = await mkdtemp(join(tmpdir(), 'desk-media-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const desk = new DeskStore(root), platform = 'xiaohongshu', sessionId = 'parent', studio = studios[key]
  const { id } = await desk.openDraft({ title: '原稿', platform })
  await desk.setSession(id, sessionId); await desk.setKind(id, platform, { form: 'video', way: 'clone' })
  const { id: other } = await desk.openDraft({ title: '另稿', platform })
  const input = join(root, key === 'image' ? 'cover.png' : 'voice.wav'), bytes = key === 'image' ? png : wav
  await writeFile(input, bytes)
  const old = key === 'image' ? (await desk.addMedia(id, { platform, role: 'cover', data: Buffer.concat([png, Buffer.from('old')]) })).path : join(root,'old.wav')
  if (key === 'voice') { await writeFile(old, wav); await desk.noteRemakeAudio(id,platform,'narration',{file:old,label:'原旁白'}) }
  const children = new Map(), calls = []
  const service = { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation: async spec => { calls.push(spec); return { result: new Promise(() => {}) } } }
  const options = { studio, desk, host: () => service, resolveFile: async path => ({path}),
    readChild: async id => children.get(id), report: e => assert.fail(e.message) }
  const api = new VideoDelegations(options)
  const dispatch = (callId, args = {}, sid = sessionId) => api.dispatch({file:input,...args},{ agent:{session:{id:sid,header:{}}}, callId, signal:new AbortController().signal })
  const task = async child => (await desk.draft(id))[studio.field].find(j => j.childId === child)
  async function finish(child, parent = sessionId, service = api) {
    children.set(child,{header:{origin:'subagent',parentSession:parent},events:[
      ['turn/start',{}],['tool/call',{name:'present',callId:'r'}],['deliverables/presented',{callId:'r',files:[{path:input}]}],
      ['tool/result',{message:{role:'tool',toolCallId:'r',isError:false}}],['turn/end',{reason:{kind:'completed'}}],
    ].map(([type,data],seq)=>({type,data:{...data,turn:1},seq,time:Date.now()}))})
    await service.settle(await task(child),true)
  }
  return {desk,platform,id,other,key,options,api,input,old,bytes,calls,dispatch,task,finish,
    preview: async () => finalPreview(await desk.draft(id),platform,p=>p)?.collaboration[0] }
}

for (const key of ['voice','image']) {
  test(key + ' 派单、接单、切稿、自动回填、原件和历史、重复回执', async t => {
    const s = await fixture(t,key)
    const {childId} = await s.dispatch('request')
    assert.equal((await s.preview()).tasks[0].state, '已接单，正在交付')
    assert.equal((await s.dispatch('request')).childId, childId); assert.equal(s.calls.length,1)
    await s.desk.draftView(s.other); await s.finish(childId); await s.finish(childId)
    assert.equal((await s.task(childId)).status,'delivered')
    const d = await s.desk.draft(s.id), row = await s.preview()
    const path = key === 'voice' ? d.remake[s.platform].audio.narration.file : row.current.src
    assert.deepEqual(await readFile(path), s.bytes); assert.equal(row.history[0].src,s.old)
    assert.equal((await s.desk.draft(s.other))[studios[key].field],undefined)
  })
  test(key + ' 父会话不符或文件变化拒收，重启后恢复', async t => {
    const s=await fixture(t,key), a=await s.dispatch('a')
    await s.finish(a.childId,'wrong'); assert.equal((await s.task(a.childId)).status,'failed')
    const b=await s.dispatch('b'); await writeFile(s.input,Buffer.concat([s.bytes,Buffer.from('changed')]))
    await s.finish(b.childId);assert.equal((await s.task(b.childId)).status,'failed')
    const c=await s.dispatch('c');await s.finish(c.childId,'parent',new VideoDelegations(s.options))
    assert.equal((await s.task(c.childId)).status,'delivered')
  })
  test(key + ' 手动换素材后晚到的交付只能进历史', async t => {
    const s=await fixture(t,key), a=await s.dispatch('a')
    if (key==='voice') await s.desk.noteRemakeAudio(s.id,s.platform,'narration',{none:true})
    else await s.desk.addMedia(s.id,{role:'cover',platform:s.platform,data:Buffer.concat([png,Buffer.from('manual')])})
    await s.finish(a.childId);assert.equal((await s.task(a.childId)).status,'history')
    assert((await s.preview()).history.length >= 1)
  })
}
test('回绝不属于原稿的位置、类型和会话', async t=>{
  const s=await fixture(t,'image'); await assert.rejects(s.dispatch('foreign',{},'unknown'))
  await assert.rejects(s.dispatch('slot',{slot:1})); await assert.rejects(s.dispatch('role',{role:'inline'}))
  await writeFile(s.input,wav); await assert.rejects(s.dispatch('type'))
  assert.equal(s.calls.length,0)
})

test('图文封面交给原稿实际的封面页，旧图保留在该页历史', async t => {
  const s = await fixture(t, 'image')
  await s.desk.setKind(s.id, s.platform, {form:'note'})
  const {childId} = await s.dispatch('note-cover', {role:'cover'})
  const task = await s.task(childId); assert.equal(task.role, 'page'); assert.equal(task.slot, 0)
  await s.finish(childId)
  const d = await s.desk.draft(s.id), result = finalPreview(d,s.platform,p=>p)
  assert.deepEqual(await readFile(result.slides[0].src),s.bytes)
  assert.equal(result.collaboration[0].history[0].src,s.old)
})

test('专业台生产进度按原稿保存，实际结束后仍能看到回执', async t => {
  const s = await fixture(t,'voice')
  const voice = {draftId:s.id,platform:s.platform,requestId:'voice-req'}
  const pic = {platform:s.platform,role:'cover',slots:[0],done:0,total:1}
  await s.desk.noteVoiceProgress({...voice,state:'running',label:'2 / 5 段'})
  await s.desk.setMaking(s.id,pic,{jobId:'pic',claim:true})
  const rows = async () => finalPreview(await s.desk.draft(s.id),s.platform,p=>p).collaboration
  assert((await rows()).some(row=>row.production?.includes('2 / 5 段')))
  await s.desk.noteVoiceProgress({...voice,state:'done',label:'旁白已放回稿子'})
  await s.desk.setMaking(s.id,null,{jobId:'pic'})
  const finished=await rows(); assert.equal(finished.find(r=>r.key==='cover:0').tasks[0].state,'已回填')
  assert.equal(finished.find(r=>r.key==='narration:0').tasks[0].state,'旁白已放回稿子')
  assert.equal((await s.desk.draft(s.other)).imageProduction,undefined)
})

for (const key of ['voice','image']) test(key+' restores the reserved file when native present canonicalizes its directory',async t=>{
  const {realpath,symlink}=await import('node:fs/promises')
  const {dirname,basename}=await import('node:path')
  const s=await fixture(t,key)
  const alias=join(dirname(s.input),'by-alias')
  await symlink(dirname(s.input),alias,'dir')
  const {childId}=await s.dispatch('alias',{file:join(alias,basename(s.input))})
  // Native DSH publishes the canonical path in its deliverables/presented event.
  const canonical=await realpath(s.input)
  const options={...s.options,readChild:async id=>{
    const child=await s.options.readChild(id)
    for(const event of child.events) if(event.type==='deliverables/presented') event.data.files[0].path=canonical
    return child
  }}
  await s.finish(childId,'parent',new VideoDelegations(options))
  assert.equal((await s.task(childId)).status,'delivered')
  assert.equal((await s.preview()).history[0].src,s.old)
})

test('finished delivery becomes failed when the reserved parent directory is no longer searchable',async t=>{
  const {chmod,copyFile,mkdir}=await import('node:fs/promises')
  const {dirname}=await import('node:path')
  const s=await fixture(t,'image')
  const locked=join(dirname(s.input),'locked'),parent=join(locked,'files'),file=join(parent,'cover.png')
  await mkdir(parent,{recursive:true});await copyFile(s.input,file)
  const {childId}=await s.dispatch('access-changed',{file})
  await chmod(locked,0)
  try {
    await s.finish(childId)
    assert.equal((await s.task(childId)).status,'failed')
  } finally {await chmod(locked,0o700)}
})

async function revisedCopy(t) {
  const s = await fixture(t, 'voice')
  const write = lines => s.desk.saveVersion(s.id, s.platform, {
    form: 'video', title: '同一条稿', shots: lines.map(line => ({ line })),
  })
  await write(['旧开头', '旧结尾'])
  await s.desk.savePlan(s.id, s.platform, { shots: [
    { mine: '旧画面一', line: '旧分镜一' }, { mine: '旧画面二', line: '旧分镜二' },
  ] })
  await write(['新开头', '新结尾'])
  // Model the actual order on disk, independently of how fast this machine runs the fixture.
  await s.desk.update(state => {
    const d = state.drafts.find(row => row.id === s.id)
    d.versions[bodyKey(s.platform, 'video')][0].at = '2026-01-01T00:00:00Z'
    delete d.plans[s.platform].voiceBasis // Earlier desktop builds only persisted the general plan timestamp.
    d.plans[s.platform].at = '2026-01-02T00:00:00Z'
    d.versions[bodyKey(s.platform, 'video')][1].at = '2026-01-03T00:00:00Z'
  })
  return { ...s, write }
}

test('后段旁白交付到新文案，成稿配音换源，旧分镜不能拿新旁白开工', async t => {
  const s = await revisedCopy(t)
  const { childId } = await s.dispatch('updated-voice')
  const request = await s.task(childId)
  assert.equal(request.script.from, 'version')
  await s.finish(childId)
  const d = await s.desk.draftView(s.id)
  const media = d.remake[s.platform].audio.narration
  assert.equal(request.script.version, versionMark(d.versions[bodyKey(s.platform, 'video')][1]))
  assert.equal(media.script.fingerprint, request.script.fingerprint)
  assert.equal(narrationUsable(d, s.platform), false, '旧分镜的制作绑定仍独立校验')
  const view = await professionalView(d, s.platform, { video: () => null, stems: async () => ({ tasks: [], stems: [] }) })
  const card = finalPreview(view, s.platform, path => path)
  assert.deepEqual(card.narration, { src: media.file, stale: false })
  assert.equal(card.collaboration.find(row => row.key === 'narration:0').history[0].src, s.old)
  assert.equal((await s.task(childId)).status, 'delivered')
})

test('旧分镜未变而成稿在声音交付途中改词，迟到旁白只进历史', async t => {
  const s = await revisedCopy(t)
  const { childId } = await s.dispatch('edited-while-pending')
  await s.write(['新的第三版', '不同的结尾'])
  await s.finish(childId)
  assert.equal((await s.task(childId)).status, 'history')
  const audio = (await s.desk.draft(s.id)).remake[s.platform].audio
  assert.equal(audio.narration.file, s.old)
  assert.equal(audio.narrations.length, 2)
})

test('只调整镜头或再次定稿，交付中和切稿后的当前旁白仍对应新文案', async t => {
  const s = await revisedCopy(t)
  const { childId } = await s.dispatch('visual-only')
  const plan = (await s.desk.draft(s.id)).plans[s.platform]
  await s.desk.savePlan(s.id, s.platform, { shots: plan.shots.map(shot => ({ ...shot, mine: '调整机位' })) })
  await s.finish(childId)
  assert.equal((await s.task(childId)).status, 'delivered')
  await s.desk.savePlan(s.id, s.platform, {}, { final: true })
  await s.desk.draftView(s.other)
  const d = await s.desk.draftView(s.id)
  const view = await professionalView(d, s.platform, { video: () => null, stems: async () => ({ tasks: [], stems: [] }) })
  assert.equal(finalPreview(view, s.platform, p => p).narration.stale, false)
})

test('只改标题到版本历史裁剪，同一台词的交付仍进当前', async t => {
  const s = await revisedCopy(t)
  await s.desk.savePlan(s.id, s.platform, { shots: [{ mine:'镜一', line:'定稿一' }, { mine:'镜二', line:'定稿二' }] })
  await s.desk.update(state => { delete state.drafts.find(x => x.id === s.id).plans[s.platform].voiceBasis })
  const { childId } = await s.dispatch('title-only')
  for (let i = 0; i < 41; i++) await s.desk.saveVersion(s.id, s.platform, { form:'video', title:'标题'+i, shots:[{line:'新开头'},{line:'新结尾'}] })
  await s.finish(childId)
  assert.equal((await s.task(childId)).status, 'delivered')
})

test('重新交付已登记的旧录音保留录音指纹，不能冒充新文案', async t => {
  const s = await revisedCopy(t)
  await s.desk.noteRemakeAudio(s.id, s.platform, 'narration', { file:s.input, label:'旧音频' })
  const oldBinding = (await s.desk.draft(s.id)).remake[s.platform].audio.narration.script
  await s.desk.noteRemakeAudio(s.id, s.platform, 'narration', { file:s.old })
  const { childId } = await s.dispatch('previous-recording')
  await s.finish(childId)
  assert.equal((await s.task(childId)).status, 'history')
  const audio = (await s.desk.draft(s.id)).remake[s.platform].audio
  assert.equal(audio.narration.file, s.old)
  assert.equal(audio.narrations.find(row => row.deskFile).script.fingerprint, oldBinding.fingerprint)
})

test('按对话附件哈希交付同一旧旁白的异路径副本，不能覆盖当前配音', async t => {
  const { mkdir, copyFile } = await import('node:fs/promises')
  const { createHash } = await import('node:crypto')
  const { dirname } = await import('node:path')
  const { resolveUserFile } = await import('../src/user-file.js')
  const s = await revisedCopy(t)
  const roots = [join(dirname(s.input), 'attachments', 'v1')]
  const sha = createHash('sha256').update(wav).digest('hex')
  const names = join(roots[0], 'files', sha.slice(0, 2), sha)
  await mkdir(names, { recursive: true })
  await copyFile(s.input, join(names, '对话旧录音.wav'))
  await s.desk.noteRemakeAudio(s.id, s.platform, 'narration', { file:s.input })
  await s.desk.noteRemakeAudio(s.id, s.platform, 'narration', { file:s.old })
  const api = new VideoDelegations({ ...s.options, resolveFile: ref => resolveUserFile(ref, {roots}) })
  const {childId} = await api.dispatch({file:'sha256:'+sha}, {agent:{session:{id:'parent',header:{}}},callId:'attachment',signal:new AbortController().signal})
  const task = await s.task(childId)
  const settled = new VideoDelegations({...s.options, readChild:async id=>{
    const child = await s.options.readChild(id)
    child.events.find(e=>e.type==='deliverables/presented').data.files[0].path = task.path
    return child
  }})
  await s.finish(childId, 'parent', settled)
  assert.equal((await s.task(childId)).status, 'history')
  assert.equal((await s.desk.draft(s.id)).remake[s.platform].audio.narration.file, s.old)
})
