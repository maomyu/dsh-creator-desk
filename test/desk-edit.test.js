import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DeskStore } from '../src/desk.js'
import { editVersionToken } from '../src/flow.js'
import { remakeAudio } from '../src/remake-data.js'

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'wb3-draft-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const desk = new DeskStore(directory)
  const { id } = await desk.openDraft({ platform: 'douyin', title: '成稿' })
  return { desk, directory, id }
}

test('整体旁白按预期版本保存；并发编辑只能成功一次，旧音轨失效', async t => {
  const { desk, id } = await fixture(t)
  await desk.saveVersion(id, 'douyin', { form:'video', title:'成稿',
    shots:[{ time:'0:00', line:'开头', visual:'封面' }, { time:'0:04', line:'结尾', visual:'下班' }] })
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file:'/旁白.wav', by:'声音工作台' })
  await desk.noteRemakeAudio(id, 'douyin', 'bgm', { file:'/伴奏.wav', by:'声音工作台' })
  await desk.saveVersion(id, 'douyin', { form:'note', title:'图文', body:'另一形式的正文' })
  const expected = editVersionToken((await desk.draft(id)).versions.douyin[0])
  const opts = { edit: { form:'video', expected } }
  const outcomes = await Promise.allSettled([
    desk.saveVersion(id, 'douyin', { script:'新开头\n\n结尾' }, '手改', opts),
    desk.saveVersion(id, 'douyin', { script:'另一个开头\n\n结尾' }, '并发手改', opts),
  ])
  assert.deepEqual(outcomes.map(item => item.status), ['fulfilled', 'rejected'])
  assert.equal(outcomes[1].reason.code, 'VERSION_CONFLICT')
  const latest = await desk.draft(id)
  const saved = latest.versions.douyin[1]
  assert.deepEqual(saved.body.shots.map(shot => [shot.time, shot.line]), [['0:00','新开头'],['0:04','结尾']])
  assert.equal(saved.scriptEdited, true)
  assert.equal(latest.remake.douyin.audio.narration.stale, true)
  assert.deepEqual(remakeAudio(latest, 'douyin').map(x=>x.role), ['bgm'])
  assert.equal(latest.versions['douyin:note'][0].body.body, '另一形式的正文')
  await assert.rejects(desk.step(id,'douyin',-1,{form:'video',expected}),{code:'VERSION_CONFLICT'})
  const undone = await desk.step(id,'douyin',-1,{form:'video',expected:editVersionToken(saved)})
  assert.equal(undone.current.douyin,0)
})

test('换原片时只发布完整文件，旧播放地址在替换或写入失败后都能读', async t => {
  const { desk, id, directory } = await fixture(t)
  const first = join(directory,'first.mp4'), second = join(directory,'second.mp4')
  await writeFile(first,'原片 A')
  await writeFile(second,'原片 B')
  const input = { name:'参考.mp4', duration:1, shots:[{ frame:Buffer.from('旧帧') }] }
  const a = (await desk.saveReference(id,'douyin',{...input,file:first})).refs.douyin
  await assert.rejects(desk.saveReference(id,'douyin',{...input,file:join(directory,'不存在.mp4')}), {code:'ENOENT'})
  assert.equal((await desk.draft(id)).refs.douyin.video,a.video)
  const b = (await desk.saveReference(id,'douyin',{...input,file:second})).refs.douyin
  assert.notEqual(a.video,b.video)
  assert.equal(await readFile(a.video,'utf8'),'原片 A')
  assert.equal(await readFile(b.video,'utf8'),'原片 B')
})

test('助理对话写新稿必须落到稿件 ID，避免写进无法显示的助理对象', async t => {
  const { desk, id } = await fixture(t)
  const { createDeskTools } = await import('../src/tools.js')
  const assistant = await desk.assistant()
  const write = createDeskTools({ defineTool:tool=>tool, desk, draftIdFor:()=>assistant.id }).find(tool=>tool.name==='desk_write')
  const body = { platform:'xiaohongshu', form:'note', title:'真实稿件', body:'保存正文' }
  const result = async opts => JSON.parse(await write.execute({ ...body,...opts }, {}))
  assert.equal((await result()).error.code,'NO_DRAFT')
  assert.equal((await desk.draft(assistant.id)).versions.xiaohongshu.length,0)
  assert.equal((await result({draftId:id})).saved,true)
  assert.equal((await desk.draft(id)).versions.xiaohongshu[0].body.body,'保存正文')
})
