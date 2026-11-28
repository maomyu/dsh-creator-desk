/**
 * 同一段对话里接着做（11-23 那段对话暴露的问题）：
 * - 原素材是从链接取来的：用户再发的图默认是素材，不把原帖海报换掉；明说才换。
 * - 自己做好的图用 desk_pictures(op=attach) 放回稿子，不再用 bash 改 desk.json。
 * - 跟对标出图：这一篇已经收下的原图就是参考，不用经过雷达。
 * - 抖音一律按视频做；抖音图文的配乐一起取下来。
 * - 完全权限：从会话自己的上下文拿权限服务，挂过工具的老会话也要补上。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { DeskStore } from '../src/desk.js'
import { createDeskTools } from '../src/tools.js'
import { createSkillTools } from '../src/skill-tools.js'
import { referencesFor } from '../src/produce.js'
import { suggestForm } from '../src/flow.js'
import { SessionHub } from '../src/session-hub.js'

const png = () => {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(4, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(4 * 13))), chunk('IEND', Buffer.alloc(0))])
}

async function setup() {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-same-')))
  const idea = await desk.addIdea({ text: '易立竞海报', link: 'https://v.douyin.com/yMx5NSItK9I/' })
  const draft = await desk.openDraft({ ideaId: idea.id })
  const poster = join(await mkdtemp(join(tmpdir(), 'poster-')), 'poster.png')
  await writeFile(poster, png())
  await desk.saveReferenceImages(draft.id, 'douyin', { name: '原帖海报', images: [png()], sourceUrl: 'https://v.douyin.com/yMx5NSItK9I/' })
  const imported = []
  const produce = { importOriginalImages: async (input) => { imported.push(input); return { available: true } } }
  const ctx = { defineTool: (t) => t, desk, draftIdFor: () => draft.id, produce }
  const tools = [...createDeskTools(ctx), ...createSkillTools(ctx)]
  const run = async (name, args) => JSON.parse(await tools.find((t) => t.name === name).execute(args, {}))
  return { desk, draft, poster, run, imported }
}

test('原素材来自链接：用户发的图收成素材，原帖海报不动', async () => {
  const { desk, draft, poster, run, imported } = await setup()
  const before = (await desk.draft(draft.id)).refs.douyin
  const r = await run('desk_origin', { op: 'images', platform: 'douyin', files: [poster] })
  assert.equal(r.kept, 'original')
  assert.equal(r.materials, 1)
  assert.equal(imported.length, 0, '没有走「换原图」')
  const after = await desk.draft(draft.id)
  assert.deepEqual(after.refs.douyin.shots.map((s) => s.path), before.shots.map((s) => s.path), '原帖海报还在')
  assert.equal(after.media.filter((m) => m.role === 'asset').length, 1, '这张进了素材')
})

test('用户明说换原图：replace=true 才换', async () => {
  const { poster, run, imported } = await setup()
  await run('desk_origin', { op: 'images', platform: 'douyin', files: [poster], replace: true })
  assert.equal(imported.length, 1)
})

test('自己做好的图：desk_pictures(op=attach) 放回指定那一张', async () => {
  const { desk, draft, poster, run } = await setup()
  const r = await run('desk_pictures', { op: 'attach', platform: 'douyin', role: 'page', slots: [2], file: poster })
  assert.equal(r.attached, true)
  const d = await desk.draft(draft.id)
  const page = d.media.find((m) => m.role === 'page' && m.slot === 2)
  assert.ok(page, '第 3 张进了稿子')
  assert.match(page.path, /page-/u, '成稿配图和原件用独立文件保存')
})

test('跟对标出图：用这一篇已经收下的原图当参考，不经过雷达', async () => {
  const { desk, draft } = await setup()
  const d = await desk.draft(draft.id)
  const refs = await referencesFor({ desk, draft: d, platform: 'douyin', role: 'page', slot: 0, look: { from: 'source' }, radar: null })
  assert.equal(refs.length, 1)
  assert.match(refs[0], /^data:image\/png;base64,/)
})

test('抖音一律按视频做', async () => {
  assert.equal(suggestForm({ refs: { douyin: { kind: 'images' } } }, 'douyin'), 'video')
})

function hubWith(agentPresets) {
  const set = []
  const presets = {
    names: ['workspace-write', 'danger-full-access'],
    state: 'workspace-write',
    resolve: (n) => (n === 'danger-full-access' ? { sandbox: 'danger-full-access', approval: 'never' } : { sandbox: 'workspace-write', approval: 'ask' }),
    current() { return this.state },
    set(session, name) { set.push(name); this.state = name },
  }
  const ctx = { effect() {}, systemPrompt: { section: () => () => {} }, on() {}, agents: { list: () => [] }, get: () => (agentPresets ? undefined : presets) }
  const hub = new SessionHub(ctx, { name: 't', folder: '/tmp/x', workspace: 'x', guide: () => '', tools: () => [], lookup: () => 'draft-1', ready: Promise.resolve() })
  const agent = { session: { id: 's1', append() {} }, ctx: { get: (n) => (agentPresets && n === 'permissionPresets' ? presets : undefined), tools: { register: () => () => {}, get: () => null } } }
  return { hub, agent, set }
}

test('完全权限：权限服务只在会话自己的上下文里也能设上', async () => {
  const { hub, agent, set } = hubWith(true)
  await hub.attach(agent)
  assert.deepEqual(set, ['danger-full-access'])
})

test('完全权限：挂过工具的老会话再打开也补上，已经是完全权限就不重复写', async () => {
  const { hub, agent, set } = hubWith(false)
  hub.attached.add(agent)
  await hub.attach(agent)
  assert.deepEqual(set, ['danger-full-access'], '老会话补上了')
  await hub.attach(agent)
  assert.deepEqual(set, ['danger-full-access'], '第二次不再写')
})
