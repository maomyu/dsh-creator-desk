/**
 * 技能优先（插件规划/对话驱动重构/开发契约.md）：自媒体工作台的小功能作为对话工具，
 * 在任何对话里都能用。这里测的是工具本身——找稿、加版本、张数、定稿、画风、出图的闸、
 * 换链接、导出和存公众号草稿的确认。出图、导出、公众号都是替身，不发任何请求。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { DeskStore } from '../src/desk.js'
import { createDeskTools } from '../src/tools.js'
import { createSkillTools, SKILL_ROUTING, SKILL_TOOL_NAMES } from '../src/skill-tools.js'
import { resolveUserFile } from '../src/user-file.js'

const png = () => {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(4, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(4 * 13))), chunk('IEND', Buffer.alloc(0))])
}
const PAGES = (n) => Array.from({ length: n }, (_, i) => ({ heading: i ? `第 ${i + 1} 页` : '封面', text: '说明' }))

async function setup({ bound = '' } = {}) {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-skill-')))
  const calls = []
  const produce = {
    make: async (input) => { calls.push(['make', input]); return { started: true } },
    export: async (input) => { calls.push(['export', input]); return { directory: '/x', files: 3, missing: input.platform === 'douyin' ? ['成片'] : [] } },
    styles: async () => ({ available: true, styles: [{ name: 'style-mag', title: '杂志大字', category: '图文', summary: '米色纸感' }] }),
    origin: async () => ({ available: true, title: '原作', text: '原话', spoken: false, url: 'https://www.xiaohongshu.com/explore/6aa421eb000000002502fbd1' }),
    refreshLink: async (input) => { calls.push(['refresh', input]); return input.pasted ? { url: 'https://www.xiaohongshu.com/explore/6aa421eb000000002502fbd1?xsec_token=ABpasted_1' } : { url: '', reason: '没搜到同一篇' } },
    wechat: async (input) => { calls.push(['wechat', input.draftId]); return { status: 'draft', account: '测试号' } },
  }
  let conversation = bound
  const ctx = { defineTool: (t) => t, desk, draftIdFor: () => conversation, produce }
  const tools = [...createDeskTools(ctx), ...createSkillTools(ctx)]
  const run = async (name, args, exec = {}) => JSON.parse(await tools.find((t) => t.name === name).execute(args, exec))
  return { desk, calls, run, tools, bind: (id) => { conversation = id } }
}

test('工具齐全，每个都有中文说明和路由说明', async () => {
  const { tools } = await setup()
  for (const name of SKILL_TOOL_NAMES) {
    const t = tools.find((x) => x.name === name)
    assert.ok(t, name)
    assert.match(t.description, /[一-龥]/)
  }
  assert.match(SKILL_ROUTING, /制作能力按用户描述调用/)
  assert.match(SKILL_ROUTING, /一次只问一件事/)
})

test('只发附件无法开稿，同一制作调用重试沿用项目，同名另一项制作独立', async () => {
  const { run, bind, desk } = await setup()
  const home = await desk.assistant()
  bind(home.id)
  const attachment = { type: 'file', attachment: { attachmentId: 'sha256:' + 'a'.repeat(64) } }
  const events = [{ type: 'user/message', data: { source: { kind: 'user' }, content: [attachment] } }]
  const execution = { callId: 'create', agent: { session: { id: 'source-chat', snapshotEvents: () => events } } }
  const newDraft = { op: 'new', title: '同名作品', platform: 'xiaohongshu' }
  const refused = await run('desk_draft', newDraft, execution)
  assert.equal(refused.error.code, 'NEED_PROJECT_INTENT')
  assert.equal((await run('desk_origin', { op: 'attach', file: 'unused' })).error.code, 'NO_DRAFT')
  assert.equal((await desk.overview()).drafts.length, 0)
  events[0].data.content.push({ type: 'text', text: '请把这个素材做成图文。' })
  const created = await run('desk_draft', newDraft, execution)
  const retried = await run('desk_draft', newDraft, execution)
  const separate = await run('desk_draft', newDraft, { ...execution, callId: 'separate' })
  assert.equal(created.draftId, retried.draftId)
  assert.notEqual(separate.draftId, created.draftId)
  assert.equal((await desk.overview()).drafts.length, 2)
})

test('普通对话里开稿：不绑定任何稿子也能做；之后的工具带着 draftId 走', async () => {
  const { run, desk } = await setup()
  const made = await run('desk_draft', { op: 'new', title: '在职备考公基', platform: 'xiaohongshu', form: 'note' })
  assert.equal(made.ok, true)
  assert.equal(made.created, true)
  assert.deepEqual(made.pictureDefaults, { xiaohongshu: 5, douyin: 4 })
  assert.deepEqual(made.show, { kind: 'draft', id: made.draftId, part: 'versions' })
  // desk_write without a draft says how to get one, in words the model can act on.
  const lost = await run('desk_write', { platform: 'xiaohongshu', title: 'x', body: 'y', pages: PAGES(2) })
  assert.equal(lost.error.code, 'NO_DRAFT')
  assert.match(lost.error.message, /desk_draft/)
  await run('desk_draft', { op: 'pictures', draftId: made.draftId, count: 4 })
  const wrote = await run('desk_write', { draftId: made.draftId, platform: 'xiaohongshu', form: 'note', title: '在职 30 天背完公基', body: '正文', pages: PAGES(4) })
  assert.equal(wrote.saved, true)
  assert.equal(wrote.pictures, 4)
  assert.equal(wrote.warning, undefined)
  assert.deepEqual(wrote.show, { kind: 'draft', id: made.draftId, part: 'copy' })
  // A page count that is not the picture count is flagged, not silently kept.
  const off = await run('desk_write', { draftId: made.draftId, platform: 'xiaohongshu', form: 'note', title: '在职 30 天背完公基', body: '正文', pages: PAGES(6) })
  assert.match(off.warning, /写了 6 页.*4 张/)
  assert.equal((await desk.draft(made.draftId)).versions.xiaohongshu.length, 2)
})

test('对话撤回和重做只移动指定形式的历史，不重新保存或串改另一形式', async () => {
  const { run, desk } = await setup()
  const d = await run('desk_draft', { op: 'new', title: '版本回归', platform: 'xiaohongshu' })
  const args = { draftId: d.draftId, platform: 'xiaohongshu', form: 'note' }
  await run('desk_write', { ...args, title: '图文第一版', body: '正文', pages: PAGES(2) })
  await run('desk_write', { ...args, title: '图文第二版', body: '新正文', pages: PAGES(2) })
  const video = { ...args, form: 'video', title: '独立视频', shots: [{ line: '开头' }, { line: '结尾' }] }
  assert.equal((await run('desk_write', video)).saved, true)
  const before = await run('desk_draft', { ...args, op: 'history' })
  assert.equal(before.version, 2)
  assert.equal(before.canUndo, true)
  assert.equal(before.canRedo, false)
  const undo = await run('desk_draft', { ...args, op: 'undo' })
  assert.equal(undo.version, 1)
  assert.equal(undo.history.length, 2)
  assert.equal(undo.body.title, '图文第一版')
  assert.equal(undo.canRedo, true)
  assert.equal((await run('desk_draft', { ...args, op: 'undo' })).error.code, 'NO_STEP')
  const redo = await run('desk_draft', { ...args, op: 'redo' })
  assert.equal(redo.version, 2)
  assert.equal(redo.body.title, '图文第二版')
  const stored = await desk.draft(d.draftId)
  assert.equal(stored.versions.xiaohongshu.length, 2)
  assert.equal(stored.versions['xiaohongshu:video'].length, 1)
  assert.equal(stored.versions['xiaohongshu:video'][0].body.title, '独立视频')
  assert.equal((await run('desk_draft', { ...args, op: 'unsupported' })).error.code, 'BAD_OP')
  assert.deepEqual((await desk.draft(d.draftId)).finals, {})
})

test('找稿：按标题里的字；没指明也没有绑定就拒绝，不再动最近改过的那篇', async () => {
  const { run } = await setup()
  const a = await run('desk_draft', { op: 'new', title: '下班后 30 秒复习法', platform: 'douyin', form: 'video', way: 'clone' })
  const b = await run('desk_draft', { op: 'new', title: '在职备考公基', platform: 'xiaohongshu' })
  const found = await run('desk_draft', { op: 'find', title: '《下班后 30 秒复习法》' })
  assert.equal(found.drafts.length, 1)
  assert.equal(found.drafts[0].draftId, a.draftId)
  assert.equal((await run('desk_draft', { op: 'find', title: '冷萃咖啡' })).drafts.length, 0)
  // No id, no bound conversation: refuse. Guessing "the most recent" used to edit someone else's draft.
  const refused = await run('desk_draft', { op: 'get' })
  assert.equal(refused.error.code, 'NO_DRAFT')
  assert.match(refused.error.message, /还没有绑稿/)
  // A title that names one draft is used without guessing.
  const byTitle = await run('desk_draft', { op: 'get', title: '30 秒复习' })
  assert.equal(byTitle.draftId, a.draftId)
  assert.equal(byTitle.note, undefined)
})

test('一个选题多个版本：抖音、小红书各有图文和视频，公众号长文；视频制作路径可稍后选定', async () => {
  const { run, desk } = await setup()
  const d = await run('desk_draft', { op: 'new', title: '在职备考公基', platform: 'xiaohongshu', form: 'note' })
  const id = d.draftId
  assert.equal((await run('desk_draft', { op: 'version', draftId: id })).error.code, 'NO_PLATFORM')
  assert.equal((await run('desk_draft', { op: 'version', draftId: id, platform: 'douyin' })).error.code, 'NO_FORM')
  assert.equal((await run('desk_draft', { op: 'version', draftId: id, platform: 'douyin', form: 'video' })).current, 'douyin')
  assert.equal((await run('desk_draft', { op: 'version', draftId: id, platform: 'douyin', form: 'video', way: 'free' })).error.code, 'NO_WAY')
  const talk = await run('desk_draft', { op: 'version', draftId: id, platform: 'douyin', form: 'video', way: 'talk' })
  assert.equal(talk.current, 'douyin')
  assert.equal(talk.hasCopy, false)
  assert.match(talk.next, /根据用户内容写视频文案/)
  await run('desk_write', { draftId: id, platform: 'douyin', form: 'video', way: 'talk', title: '口播', shots: [{ line: '第一句' }, { line: '第二句' }], body: '' })
  const wx = await run('desk_draft', { op: 'version', draftId: id, platform: 'wechat' })
  assert.equal(wx.current, 'wechat')
  await run('desk_write', { draftId: id, platform: 'wechat', title: '长文', markdown: '## 一\n\n' + '正文'.repeat(30) })
  const sum = await run('desk_draft', { op: 'get', draftId: id })
  assert.deepEqual(sum.versions.map((v) => `${v.platform}:${v.form}${v.way ? ':' + v.way : ''}`).sort(), ['douyin:video:talk', 'wechat:article'])
  assert.equal((await desk.draft(id)).kinds.douyin.way, 'talk')
})

test('明确标题优先于绑定；找不到或有歧义时不能修改另一篇稿件', async () => {
  const { run, desk, bind } = await setup()
  const a = await run('desk_draft', { op: 'new', title: '甲的周计划', platform: 'xiaohongshu' })
  const b = await run('desk_draft', { op: 'new', title: '乙的周计划', platform: 'xiaohongshu' })
  const missing = await run('desk_draft', { op: 'pictures', title: '不存在的稿件', count: 9 })
  assert.equal(missing.error.code, 'NO_DRAFT')
  assert.equal(await desk.picturesFor(b.draftId, 'xiaohongshu'), 5)
  const ambiguous = await run('desk_draft', { op: 'pictures', title: '周计划', count: 9 })
  assert.equal(ambiguous.error.code, 'AMBIGUOUS_DRAFT')
  assert.equal(await desk.picturesFor(a.draftId, 'xiaohongshu'), 5)
  assert.equal(await desk.picturesFor(b.draftId, 'xiaohongshu'), 5)
  bind(a.draftId)
  assert.equal((await run('desk_draft', { op: 'get', title: '乙的周计划' })).draftId, b.draftId)
})

test('定稿由用户说了才记；图文的闸：没定稿不出图，画风没确认只出第一张', async () => {
  const { run, calls, desk } = await setup()
  const id = (await run('desk_draft', { op: 'new', title: '在职备考公基', platform: 'xiaohongshu', form: 'note' })).draftId
  await run('desk_draft', { op: 'pictures', draftId: id, count: 3 })
  await run('desk_write', { draftId: id, platform: 'xiaohongshu', form: 'note', title: '标题', body: '正文', pages: PAGES(3) })
  assert.equal((await run('desk_pictures', { draftId: id })).error.code, 'NOT_FINAL')
  const fin = await run('desk_draft', { op: 'final', draftId: id })
  assert.equal(fin.final, true)
  assert.match(fin.next, /desk_look/)
  // Directions: the first is in use; picking another replaces it; confirming opens the rest.
  const dirs = await run('desk_look', { op: 'directions', draftId: id, directions: [{ name: '暖色杂志', why: 'a', colors: ['#f2e4d3'], prompt: '米色纸张' }, { name: '黑白编辑', why: 'b', colors: ['#111111'], prompt: '纯白底' }] })
  assert.equal(dirs.using, '暖色杂志')
  assert.equal((await run('desk_look', { op: 'pick', draftId: id, pick: 5 })).error.code, 'BAD_PICK')
  assert.equal((await run('desk_look', { op: 'pick', draftId: id, pick: 1 })).using, '黑白编辑')
  // Before the look is confirmed: only the cover.
  assert.equal((await run('desk_pictures', { draftId: id })).error.code, 'LOOK_FIRST')
  const cover = await run('desk_pictures', { draftId: id, slots: [0] })
  assert.equal(cover.started, true)
  assert.deepEqual(calls.at(-1)[1].slots, [0])
  assert.equal((await run('desk_look', { op: 'confirm', draftId: id })).confirmed, true)
  await desk.addMedia(id, { role: 'page', platform: 'xiaohongshu', slot: 1, data: png() })
  const rest = await run('desk_pictures', { draftId: id })
  assert.deepEqual(rest.slots, [0, 2], 'skip completed slots in the chosen count')
  assert.deepEqual(rest.show, { kind: 'draft', id, part: 'pictures' })
  // The library needs a real style name.
  assert.equal((await run('desk_look', { op: 'set', draftId: id, from: 'library', style: '没有这个' })).error.code, 'NO_STYLE')
  assert.equal((await run('desk_look', { op: 'set', draftId: id, from: 'library', style: '杂志大字' })).look.style, 'style-mag')
  assert.equal((await run('desk_look', { op: 'styles' })).styles[0].name, 'style-mag')
})

test('绑定了稿子的对话（工作台自己的）不用传 draftId', async () => {
  const { run, bind } = await setup()
  const id = (await run('desk_draft', { op: 'new', title: '在职备考公基', platform: 'xiaohongshu', form: 'note' })).draftId
  await run('desk_draft', { op: 'new', title: '另一篇更新的', platform: 'douyin' })
  bind(id)
  const r = await run('desk_draft', { op: 'pictures', count: 6, asDefault: true })
  assert.equal(r.draftId, id)
  assert.equal(r.pictures, 6)
  assert.equal(r.default, 6)
  assert.equal(r.note, undefined, 'not a guess')
})

test('导出和公众号：发布包说清缺什么；存草稿要头图，并且要用户同意过', async () => {
  const { run, desk, calls } = await setup()
  const id = (await run('desk_draft', { op: 'new', title: '在职备考公基', platform: 'douyin', form: 'note' })).draftId
  await run('desk_draft', { op: 'new', title: '另一篇更新的稿子', platform: 'xiaohongshu' })
  const pkg = await run('desk_export', { op: 'package', title: '《在职备考公基》' })
  assert.equal(pkg.draftId, id)
  assert.deepEqual(pkg.missing, ['成片'])
  assert.match(pkg.note, /草稿包.*成片/)
  assert.equal((await run('desk_export', { op: 'wechat', draftId: id, confirmed: true })).error.code, 'EMPTY')
  await run('desk_draft', { op: 'version', draftId: id, platform: 'wechat' })
  await run('desk_write', { draftId: id, platform: 'wechat', title: '长文', markdown: '## 一\n\n' + '正文'.repeat(30) })
  assert.equal((await run('desk_export', { op: 'wechat', draftId: id, confirmed: true })).error.code, 'NO_COVER')
  await desk.addMedia(id, { role: 'cover', platform: 'wechat', slot: 0, data: png() })
  const ask = await run('desk_export', { op: 'wechat', draftId: id })
  assert.equal(ask.error.code, 'CONFIRM_FIRST')
  assert.equal(calls.some((c) => c[0] === 'wechat'), false, 'nothing is saved before the user agrees')
  const saved = await run('desk_export', { op: 'wechat', draftId: id, confirmed: true })
  assert.equal(saved.status, 'draft')
  assert.deepEqual(calls.at(-1), ['wechat', id])
  // The model often names the platform even where it is implied: that is accepted, not an argument error.
  const theme = await run('desk_export', { op: 'theme', draftId: id, platform: 'wechat', theme: Object.keys((await import('../src/publish/themes.js')).THEMES)[1] })
  const local = await run('desk_export', { op: 'package', draftId: id, platform: 'wechat' })
  assert.equal(local.ok, true)
  assert.equal(local.platform, 'wechat')
  assert.deepEqual(calls.at(-1), ['export', {draftId: id, platform: 'wechat'}])
  assert.match(local.note, /尚未存入/)
  assert.equal(theme.ok, true)
})

test('原帖：读原话；小红书换链接找不到时说下一步，贴了分享链接就用它', async () => {
  const { run, desk } = await setup()
  const idea = await desk.addIdea({ text: '公基', link: 'https://www.xiaohongshu.com/explore/6aa421eb000000002502fbd1' })
  const d = await desk.openDraft({ ideaId: idea.id })
  const read = await run('desk_origin', { draftId: d.id })
  assert.equal(read.text, '原话')
  assert.match(read.link, /缺访问参数/, 'a link that will not open is said so')
  const miss = await run('desk_origin', { op: 'refresh', draftId: d.id })
  assert.equal(miss.ok, false)
  assert.match(miss.next, /分享/)
  const hit = await run('desk_origin', { op: 'refresh', draftId: d.id, pasted: 'http://xhslink.com/a/abc 复制本条信息' })
  assert.match(hit.url, /xsec_token=ABpasted_1/)
  const plain = (await run('desk_draft', { op: 'new', title: '没有原帖', platform: 'douyin' })).draftId
  assert.equal((await run('desk_origin', { op: 'refresh', draftId: plain })).error.code, 'NO_XHS')
})

test('原帖刷新接受当前稿件的 cn/com 短链并交给宿主核对身份', async () => {
  const { run, desk, calls } = await setup()
  for (const link of ['https://xhslink.cn/o/reference', 'https://xhslink.com/a/reference']) {
    const idea = await desk.addIdea({ text: '短链稿', link })
    const d = await desk.openDraft({ ideaId: idea.id })
    const result = await run('desk_origin', { op: 'refresh', draftId: d.id, pasted: link })
    assert.equal(result.ok, true)
    assert.equal(calls.at(-1)[1].url, link)
    assert.equal(calls.at(-1)[1].pasted, link)
  }
})

test('宿主冻结工具参数时仍能按风格标题选择风格库', async () => {
  const {run,desk} = await setup();
  const d=await run('desk_draft', Object.freeze({op:'new',title:'冻结参数验收',platform:'xiaohongshu',form:'note'}));
  const a=Object.freeze({op:'set',draftId:d.draftId,platform:'xiaohongshu',from:'library',style:'杂志大字'});
  const r=await run('desk_look',a);
  assert.equal(r.ok,true);assert.equal(r.look.style,'style-mag');assert.equal(a.style,'杂志大字');
  assert.equal((await desk.draft(d.draftId)).looks.xiaohongshu.title,'杂志大字');
});


test('公众号画风、方向选择与确认只写公众号，不覆盖小红书', async () => {
  const {desk, run} = await setup()
  const d = await run('desk_draft', {op:'new', title:'跨平台画风', platform:'xiaohongshu', form:'note'})
  await run('desk_look', {op:'set', draftId:d.draftId, platform:'xiaohongshu', from:'auto', note:'蓝色'})
  const before = (await desk.draft(d.draftId)).looks.xiaohongshu
  await run('desk_draft', {op:'version',draftId:d.draftId,platform:'wechat'})
  const set = await run('desk_look', {op:'set',draftId:d.draftId,platform:'wechat',from:'library',style:'杂志大字'})
  assert.equal(set.platform, 'wechat')
  assert.equal(set.look.style, 'style-mag')
  await run('desk_look', {op:'directions',draftId:d.draftId,platform:'wechat',directions:[{name:'留白',prompt:'白底黑字'}, {name:'朱红',prompt:'暖纸朱红'}]})
  const pick = await run('desk_look', {op:'pick',draftId:d.draftId,platform:'wechat',pick:1})
  assert.equal(pick.platform, 'wechat')
  assert.equal(pick.using, '朱红')
  await run('desk_look', {op:'confirm',draftId:d.draftId,platform:'wechat'})
  const after = await desk.draft(d.draftId)
  assert.deepEqual(after.looks.xiaohongshu, before)
  assert.equal(after.looks.wechat.confirmed, true)
})

test('用户发来的素材：附件 id 直接收进这一篇，模型手里没有路径也能用', async () => {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const HASH = 'b48b5945fe19a1d9d6057f41c50b0f31315609462c88834555b81a9bd2928eb1'
  const home = await mkdtemp(join(tmpdir(), 'desk-att-'))
  const dir = join(home, 'attachments', 'v1', 'files', HASH.slice(0, 2), HASH)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '我的PPT录屏.mp4'), 'mp4-bytes')

  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-skill-')))
  const draft = await desk.openDraft({ title: '四选一 PPT', platform: 'xiaohongshu', form: 'video' })
  const taken = []
  const produce = { takeMaterial: async (input) => { taken.push(input); return { media: { id: `m${taken.length}` } } } }
  const tools = createSkillTools({
    defineTool: (t) => t, desk, draftIdFor: () => '', produce,
    resolveFile: (ref) => resolveUserFile(ref, { dataRoots: [home] }),
  })
  const run = async (name, args) => JSON.parse(await tools.find((t) => t.name === name).execute(args, {}))

  const r = await run('desk_origin', { op: 'material', draftId: draft.id, platform: 'xiaohongshu', files: [`sha256:${HASH}`] })
  assert.equal(r.ok, true)
  assert.equal(r.count, 1)
  assert.equal(r.show.part, 'assets')
  assert.ok(taken[0].file.endsWith(join('files', HASH.slice(0, 2), HASH, '我的PPT录屏.mp4')), '工具拿到的是能直接读的本机文件')
  assert.equal(taken[0].name, '我的PPT录屏.mp4', '原来的文件名留着')
  assert.match(r.next, /素材已存到这篇/)

  const gone = await run('desk_origin', { op: 'material', draftId: draft.id, platform: 'xiaohongshu', files: [`sha256:${'0'.repeat(64)}`] })
  assert.ok(gone.error, '找不到的附件要报错')
  assert.match(gone.error.message, /重新发/)
})
