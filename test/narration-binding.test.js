import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { DeskStore, narrationLines, narrationScript, narrationStale, cleanScriptBinding } from '../src/desk.js'
import { remakeAudio } from '../src/remake-data.js'
import { editVersionToken, narrationNote } from '../src/flow.js'

const hash = (lines) => createHash('sha256').update(JSON.stringify(lines)).digest('hex')

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'desk-narration-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const desk = new DeskStore(directory)
  const draft = await desk.openDraft({ platform: 'douyin', title: '旁白绑定' })
  await desk.saveVersion(draft.id, 'douyin', { form: 'video', way: 'clone', title: '旁白绑定',
    shots: [{ time: '0:00', line: '开头', visual: '封面' }, { time: '0:04', line: '结尾', visual: '下班' }] })
  return { desk, directory, id: draft.id }
}

test('采用旁白时记下它念的台词指纹；新版换槽位，旧版留在历史里', async t => {
  const { desk, id } = await fixture(t)
  const before = await desk.draft(id)
  assert.equal(narrationLines(before, 'douyin').join('|'), '开头|结尾')
  const expected = hash(['开头', '结尾'])
  assert.equal(narrationScript(before, 'douyin').fingerprint, expected)

  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n1.wav', label: '第一版', seconds: 10, by: '声音工作台' })
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n2.wav', label: '第二版', seconds: 11, by: '声音工作台' })
  const audio = (await desk.draft(id)).remake.douyin.audio
  assert.equal(audio.narration.file, '/n2.wav')
  assert.deepEqual(audio.narrations.map((x) => x.file), ['/n1.wav', '/n2.wav'])
  assert.equal(audio.narration.script.fingerprint, expected)
  assert.equal(audio.narration.script.from, 'version')
  assert.equal(audio.narration.stale, undefined)
  assert.deepEqual(remakeAudio(await desk.draft(id), 'douyin').map((x) => x.file), ['/n2.wav'])
})

test('声音工作台带来的绑定被原样记住，不用按采用时的台词改记', async t => {
  const { desk, id } = await fixture(t)
  const binding = await desk.narrationBinding(id, 'douyin')
  assert.equal(binding.fingerprint, hash(['开头', '结尾']))
  assert.equal(binding.lines, 2)
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/voice.wav', script: binding, by: '声音工作台' })
  const audio = (await desk.draft(id)).remake.douyin.audio
  assert.equal(audio.narration.script.fingerprint, binding.fingerprint)
  assert.equal(cleanScriptBinding({ fingerprint: 'zzz' }), null)
  assert.equal(cleanScriptBinding({ fingerprint: binding.fingerprint, lines: 2 }).fingerprint, binding.fingerprint)
})

test('改稿后旧旁白保留在历史里，但标「文案已更新，待重新配音」，不再当作当前旁白用', async t => {
  const { desk, id } = await fixture(t)
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n1.wav', label: '第一版', by: '声音工作台' })
  await desk.noteRemakeAudio(id, 'douyin', 'bgm', { file: '/bgm.wav', by: '声音工作台' })
  const base = (await desk.draft(id)).versions.douyin[0]
  await desk.saveVersion(id, 'douyin', { script: '新开头\n\n结尾' }, '手改', { edit: { form: 'video', expected: editVersionToken(base) } })

  const latest = await desk.draft(id)
  const audio = latest.remake.douyin.audio
  assert.equal(audio.narration.file, '/n1.wav', '文件还在，没被删')
  assert.equal(audio.narration.stale, true, '当前旁白标记失效')
  assert.deepEqual(audio.narrations.map((x) => x.file), ['/n1.wav'], '旧版仍在历史里')
  assert.deepEqual(remakeAudio(latest, 'douyin').map((x) => x.role), ['bgm'], '制作时不会再拿它当当前旁白')
  assert.equal(narrationNote(audio.narration, audio.narration), '文案已更新，待重新配音')
})

test('撤回改稿后同一段旁白重新有效，不必重配', async t => {
  const { desk, id } = await fixture(t)
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n1.wav', label: '第一版', by: '声音工作台' })
  const base = (await desk.draft(id)).versions.douyin[0]
  await desk.saveVersion(id, 'douyin', { script: '新开头\n\n结尾' }, '手改', { edit: { form: 'video', expected: editVersionToken(base) } })
  const changed = (await desk.draft(id)).versions.douyin[1]
  assert.equal((await desk.draft(id)).remake.douyin.audio.narration.stale, true)

  await desk.step(id, 'douyin', -1, { form: 'video', expected: editVersionToken(changed) })
  const undone = await desk.draft(id)
  assert.equal(undone.remake.douyin.audio.narration.stale, undefined)
  assert.deepEqual(remakeAudio(undone, 'douyin').map((x) => x.role), ['narration'])
  assert.equal(narrationNote(undone.remake.douyin.audio.narration, undone.remake.douyin.audio.narration), '第一版')
})

test('新旁白采用后替换槽位并恢复有效；旧的两版都留在历史里', async t => {
  const { desk, id } = await fixture(t)
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n1.wav', label: '第一版', by: '声音工作台' })
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n2.wav', label: '第二版', by: '声音工作台' })
  const base = (await desk.draft(id)).versions.douyin[0]
  await desk.saveVersion(id, 'douyin', { script: '新开头\n\n结尾' }, '手改', { edit: { form: 'video', expected: editVersionToken(base) } })

  // 声音工作台按改后的台词重配，并把配音开始时记下的绑定带回来。
  const binding = await desk.narrationBinding(id, 'douyin')
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n3.wav', label: '第三版', by: '声音工作台', script: binding })

  const audio = (await desk.draft(id)).remake.douyin.audio
  assert.equal(audio.narration.file, '/n3.wav')
  assert.equal(audio.narration.stale, undefined, '新旁白对得上改后的台词')
  assert.deepEqual(audio.narrations.map((x) => x.file), ['/n1.wav', '/n2.wav', '/n3.wav'], '旧版一个不删')
  assert.equal(audio.narrations[0].stale, true, '旧版自己仍记着台词已更新')
  assert.equal(narrationNote(audio.narrations[0], audio.narration), '文案已更新')
  assert.equal(narrationNote(audio.narration, audio.narration), '第三版')
  assert.deepEqual(remakeAudio(await desk.draft(id), 'douyin').map((x) => x.file), ['/n3.wav'])
})

test('对不上当前台词的新旁白不会被静默当成当前旁白', async t => {
  const { desk, id } = await fixture(t)
  const staleScript = { ...(await desk.narrationBinding(id, 'douyin')) }
  const base = (await desk.draft(id)).versions.douyin[0]
  await desk.saveVersion(id, 'douyin', { script: '改过的开头\n\n结尾' }, '手改', { edit: { form: 'video', expected: editVersionToken(base) } })
  // 采用时带的是改稿前的绑定：文件挂上去了，但明确标记待重新配音。
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/old.wav', label: '改稿前配的', script: staleScript, by: '声音工作台' })
  const latest = await desk.draft(id)
  assert.equal(latest.remake.douyin.audio.narration.stale, true)
  assert.deepEqual(remakeAudio(latest, 'douyin'), [])
})

test('复刻方案改了台词也算改稿：旁白标的还是方案那版台词', async t => {
  const { desk, id } = await fixture(t)
  await desk.savePlan(id, 'douyin', { shots: [{ mine: '第一个画面', line: '甲' }, { mine: '第二个画面', line: '乙' }] })
  assert.deepEqual(narrationLines(await desk.draft(id), 'douyin'), ['甲', '乙'])
  const binding = await desk.narrationBinding(id, 'douyin')
  assert.equal(binding.from, 'plan')
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/plan.wav', script: binding, by: '声音工作台' })
  assert.equal((await desk.draft(id)).remake.douyin.audio.narration.stale, undefined)

  await desk.savePlan(id, 'douyin', { shots: [{ mine: '第一个画面', line: '甲改' }, { mine: '第二个画面', line: '乙' }] })
  const latest = await desk.draft(id)
  assert.equal(latest.remake.douyin.audio.narration.stale, true, '方案台词变了，旁白待重配')
  assert.deepEqual(remakeAudio(latest, 'douyin'), [])
})

test('原片分析只重分镜头时沿用已采用的旁白，历史失效标记也可重新判定', async t => {
  const { desk, id } = await fixture(t)
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n1.wav', by: '声音工作台' })
  const shots = ['开', '头结', '尾'].map(line => ({ mine: '镜头', line }))
  await desk.savePlan(id, 'douyin', { shots })
  const saved = await desk.draft(id)
  assert.deepEqual(narrationLines(saved, 'douyin'), ['开', '头结', '尾'])
  const { narration } = saved.remake.douyin.audio
  assert.equal(narration.script.fingerprint, hash(['开头', '结尾']))
  assert.equal(narration.stale, undefined)

  // Old analysis passes marked this same recording stale because the number of lines changed.
  await desk.update((state) => {
    state.drafts.find(draft => draft.id === id).remake.douyin.audio.narration.stale = true
  })
  assert.equal((await desk.draftView(id)).remake.douyin.audio.narration.stale, undefined)
  assert.deepEqual(remakeAudio(await desk.draft(id), 'douyin').map(track => track.file), ['/n1.wav'])

  await desk.savePlan(id, 'douyin', { shots: [...shots.slice(0, 2), { mine: '镜头', line: '末' }] })
  assert.equal((await desk.draftView(id)).remake.douyin.audio.narration.stale, true)
  assert.deepEqual(remakeAudio(await desk.draft(id), 'douyin'), [])
})

test('读稿给页面时按指纹重算，旧数据里没标记也能看出失效', async t => {
  const { desk, id } = await fixture(t)
  await desk.noteRemakeAudio(id, 'douyin', 'narration', { file: '/n1.wav', label: '第一版', by: '声音工作台' })
  // 模拟旧版或别的写入路径：只换台词，没有同步旁白标记。
  await desk.update((s) => {
    const d = s.drafts.find((x) => x.id === id)
    const v = d.versions.douyin[0]
    v.body = { ...v.body, shots: [{ ...v.body.shots[0], line: '别处改的开头' }, v.body.shots[1]] }
    return d
  })
  const stored = await desk.draft(id)
  assert.equal(stored.remake.douyin.audio.narration.stale, undefined, '磁盘上确实没标记')
  const view = await desk.draftView(id)
  assert.equal(view.remake.douyin.audio.narration.stale, true, '读出来重新按指纹算')
  assert.equal(view.remake.douyin.audio.narration.script.fingerprint, hash(['开头', '结尾']))
})

test('老数据没有绑定：沿用原来留下的 stale 标记，不会被当成有效旁白', async t => {
  const { desk, id } = await fixture(t)
  await desk.update((s) => {
    const d = s.drafts.find((x) => x.id === id)
    d.remake = { douyin: { audio: { narration: { file: '/legacy.wav', stale: true } } } }
    return d
  })
  const legacy = await desk.draft(id)
  assert.equal(narrationStale(legacy.remake.douyin.audio.narration, narrationScript(legacy, 'douyin')), true)
  assert.deepEqual(remakeAudio(legacy, 'douyin'), [])
})
