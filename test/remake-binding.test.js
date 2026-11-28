import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { materialKeys, remakeInputKey } from '../src/remake-data.js'

// The video workbench binds every quote and every build to the draft's render input. The two
// keys below are that binding: remakeInputKey must change exactly when the render input changes,
// and materialKeys must say which shots still match the last accepted render (the evidence a
// single-shot revision reuses the other outputs with).

const platform = 'douyin'
const png = tag => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.from(String(tag).padEnd(8, '.'))])
const video = Buffer.from('    ftypmp42 test video')

async function setup(t) {
  const folder = await mkdtemp(join(tmpdir(), 'desk-remake-binding-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const desk = new DeskStore(folder)
  const draft = await desk.openDraft({ title: '三镜报价', platform })
  const reference = join(folder, 'reference.mp4')
  await writeFile(reference, video)
  const frame = Buffer.from('test frame')
  await desk.saveReference(draft.id, platform, { file: reference, duration: 2.23, name: 'reference.mp4',
    shots: [
      { start: 0, end: 0.7, frame },
      { start: 0.7, end: 1.5, frame },
      { start: 1.5, end: 2.23, frame },
    ] })
  await desk.saveVersion(draft.id, platform, { title: '三镜报价', shots: [{ line: '第一镜' }, { line: '第二镜' }, { line: '第三镜' }] })
  await desk.addMedia(draft.id, { role: 'asset', platform, slot: 0, data: png('first'), mime: 'image/png', source: '我的实拍.png' })
  await desk.savePlan(draft.id, platform, { shots: [
    { ref: 0, source: 'upload', asset: '我的实拍', mine: '真实画面', line: '第一镜' },
    { ref: 1, source: 'image', mine: '生成画面一', prompt: '一张桌面照', line: '第二镜' },
    { ref: 2, source: 'video', mine: '生成画面二', prompt: '一段运镜', line: '第三镜' },
  ] }, { final: true })
  // A prepared production stores the render title it was prepared with; publishing edits after
  // that are not render inputs.
  await desk.update(s => {
    const d = s.drafts.find(x => x.id === draft.id)
    d.remake = { [platform]: { production: { renderTitle: '三镜报价' } } }
    return d
  })
  const key = async () => remakeInputKey(await desk.draft(draft.id), platform)
  const keys = async () => materialKeys(await desk.draft(draft.id), platform)
  const plan = async () => (await desk.draft(draft.id)).plans[platform]
  const shot = (index, patch) => plan().then(p => ({ shots: p.shots.map((s, i) => i === index ? { ...s, ...patch } : s) }))
  return { folder, desk, id: draft.id, key, keys, plan, shot }
}

test('remakeInputKey changes only when the render input changes', async t => {
  const h = await setup(t)
  const base = await h.key()
  assert.match(base, /^[0-9a-f]{64}$/)

  // Publishing metadata: a new title version is not a new render.
  await h.desk.saveVersion(h.id, platform, { title: '换个发布标题', shots: [{ line: '第一镜' }, { line: '第二镜' }, { line: '第三镜' }] })
  assert.equal(await h.key(), base)

  // A shot edit is a new render input, so a quote prepared for the old input cannot be reused.
  await h.desk.savePlan(h.id, platform, await h.shot(1, { prompt: '换一张桌面照' }), { final: true })
  const edited = await h.key()
  assert.notEqual(edited, base)
  assert.equal(edited.length, 64)
  // Putting the same input back makes the old quote applicable again.
  await h.desk.savePlan(h.id, platform, await h.shot(1, { prompt: '一张桌面照' }), { final: true })
  assert.equal(await h.key(), base)

  // An unfinalized plan has no render input at all: nothing can be prepared or quoted for it.
  await h.desk.savePlan(h.id, platform, {})
  assert.equal(await h.key(), '')
  await h.desk.savePlan(h.id, platform, {}, { final: true })
  assert.equal(await h.key(), base)

  // Swapping the uploaded material is a render-input change even when the plan is untouched.
  await h.desk.addMedia(h.id, { role: 'asset', platform, slot: 0, data: png('second'), mime: 'image/png', source: '换过的实拍.png' })
  const afterAsset = await h.key()
  assert.notEqual(afterAsset, base)

  // The narration that goes into the brief is a render input too.
  await h.desk.noteRemakeAudio(h.id, platform, 'narration', { file: join(h.folder, 'voice.wav'), label: '旁白', seconds: 2, by: 'voice' })
  const afterVoice = await h.key()
  assert.notEqual(afterVoice, afterAsset)

  // Only the look fields that reach the brief count: re-confirming the same look must not
  // invalidate a quote, while choosing a different look must.
  await h.desk.setLook(h.id, platform, { from: 'library', style: 'style-magazine', title: '杂志感', confirmed: false })
  const looked = await h.key()
  await h.desk.setLook(h.id, platform, { from: 'library', style: 'style-magazine', title: '杂志感', confirmed: true })
  assert.equal(await h.key(), looked)
  await h.desk.setLook(h.id, platform, { from: 'auto', note: '冷色调，大面积留白' })
  assert.notEqual(await h.key(), looked)

  // Re-splitting the reference changes the source evidence the plan is built on.
  const beforeReference = await h.key()
  await h.desk.saveReference(h.id, platform, { file: join(h.folder, 'reference.mp4'), duration: 2.23, name: 'reference.mp4',
    shots: [[0, 0.7], [0.7, 1.5], [1.5, 2.23]].map(([start, end]) => ({ start, end, frame: Buffer.from('test frame') })) })
  assert.notEqual(await h.key(), beforeReference)
})

test('materialKeys tell a single-shot revision which shots may reuse the accepted render', async t => {
  const h = await setup(t)
  const base = await h.keys()
  assert.equal(base.length, 3)
  assert.match(base[0], /^[0-9a-f]{64}$/)
  assert.match(base[1], /^[0-9a-f]{64}$/)
  assert.match(base[2], /^[0-9a-f]{64}$/)
  assert.equal(new Set(base).size, 3)

  // Editing one generated shot moves only that shot's key; the upload and the other generated
  // shot keep theirs, so their previous outputs stay reusable.
  await h.desk.savePlan(h.id, platform, await h.shot(1, { prompt: '第二镜换一张桌面照' }), { final: true })
  const edited = await h.keys()
  assert.equal(edited[0], base[0])
  assert.notEqual(edited[1], base[1])
  assert.equal(edited[2], base[2])
  assert.notEqual(await h.key(), '')
  const beforeLine = await h.key()

  // Editing only a narration line changes the render brief but not any shot's material.
  await h.desk.savePlan(h.id, platform, await h.shot(1, { line: '第二镜的台词换一句' }), { final: true })
  assert.deepEqual(await h.keys(), edited)
  assert.notEqual(await h.key(), beforeLine)

  // Replacing the uploaded material moves only the upload key; identical bytes keep it.
  await h.desk.addMedia(h.id, { role: 'asset', platform, slot: 0, data: png('replacement'), mime: 'image/png', source: '换过的实拍.png' })
  const replaced = await h.keys()
  assert.notEqual(replaced[0], edited[0])
  assert.equal(replaced[1], edited[1])
  assert.equal(replaced[2], edited[2])
  await h.desk.addMedia(h.id, { role: 'asset', platform, slot: 0, data: png('replacement'), mime: 'image/png', source: '换过的实拍.png' })
  assert.deepEqual(await h.keys(), replaced)

  // A new look re-renders the generated shots: their keys move together; re-confirming the same
  // look does not.
  await h.desk.setLook(h.id, platform, { from: 'library', style: 'style-magazine', title: '杂志感', confirmed: false })
  const looked = await h.keys()
  assert.equal(looked[0], replaced[0])
  assert.notEqual(looked[1], replaced[1])
  assert.notEqual(looked[2], replaced[2])
  await h.desk.setLook(h.id, platform, { from: 'library', style: 'style-magazine', title: '杂志感', confirmed: true })
  assert.deepEqual(await h.keys(), looked)

  // A code shot has no material to reuse: the key is empty and it never counts as reusable.
  await h.desk.savePlan(h.id, platform, await h.shot(2, { source: 'code', prompt: '' }), { final: true })
  const coded = await h.keys()
  assert.equal(coded[2], '')
  assert.equal(coded[0], looked[0])
  assert.equal(coded[1], looked[1])
})
