/**
 * 图数贯通：一篇图文设成 4 张（含封面）后，文案页数、图片槽位、预览和导出都只认这 4 张。
 * 少设张数时旧图不删（用户还能恢复），但当前发布包只装 4 张。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { DeskStore } from '../src/desk.js'
import { createDeskTools } from '../src/tools.js'
import { createSkillTools } from '../src/skill-tools.js'
import { finalPreview } from '../src/stage/final-preview.js'

globalThis.document = { baseURI: 'https://desk.example/' }
import { platformPackage } from '../src/produce.js'
import { PublisherStore } from '../src/publish/store.js'
import { localAccess } from '../src/local-access.js'

const png = (seed = 1) => {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(4, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(16 + seed))), chunk('IEND', Buffer.alloc(0))])
}
const PAGES = (n) => Array.from({ length: n }, (_, i) => ({ heading: i ? `第 ${i + 1} 页` : '封面', text: '说明' }))

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'desk-pictures-'))
  const desk = new DeskStore(directory)
  const made = []
  const produce = {
    make: async (input) => { made.push(input); return { started: true } },
    export: async () => ({ directory: '/x', files: 0, missing: [] }),
  }
  const ctx = { defineTool: (t) => t, desk, draftIdFor: () => '', produce }
  const tools = [...createDeskTools(ctx), ...createSkillTools(ctx)]
  const run = async (name, args) => JSON.parse(await tools.find((t) => t.name === name).execute(args, {}))
  return { directory, desk, made, run }
}

test('图数贯通：改成 4 张后，文案 4 页、槽位只排 0–3、预览 4 页、发布包只装 4 张', async () => {
  const { directory, desk, made, run } = await setup()
  const id = (await run('desk_draft', { op: 'new', title: '四张贯通', platform: 'xiaohongshu', form: 'note' })).draftId

  // 先按 8 张做了一版：文案 8 页，8 张图都在稿子里。
  await run('desk_draft', { op: 'pictures', draftId: id, count: 8 })
  await run('desk_write', { draftId: id, platform: 'xiaohongshu', form: 'note', title: '四张贯通', body: '正文', pages: PAGES(8) })
  for (let slot = 0; slot < 8; slot += 1) await desk.addMedia(id, { role: 'page', platform: 'xiaohongshu', slot, data: png(slot) })

  // 用户改成 4 张，文案按 4 页重存。
  const count = await run('desk_draft', { op: 'pictures', draftId: id, count: 4 })
  assert.equal(count.pictures, 4)
  const wrote = await run('desk_write', { draftId: id, platform: 'xiaohongshu', form: 'note', title: '四张贯通', body: '正文', pages: PAGES(4) })
  assert.equal(wrote.pages, 4)
  assert.equal(wrote.pictures, 4)
  assert.equal(wrote.warning, undefined)

  const beforeEdit = await desk.draft(id)
  const version = beforeEdit.versions.xiaohongshu[beforeEdit.current.xiaohongshu]

  // 1 文案页数：只认 4 页。
  assert.equal(version.body.pages.length, 4)

  // 2 图片槽位：只排 0–3。旧的第 5–8 张不删，也不会再排一遍；缺一张时只补这一张。
  assert.equal(await desk.picturesFor(id, 'xiaohongshu'), 4)
  await desk.setFinal(id, 'xiaohongshu')
  await desk.setLook(id, 'xiaohongshu', { from: 'auto', note: '米白纸张，留白', confirmed: true })
  assert.equal((await run('desk_pictures', { draftId: id })).started, false, '4 张都齐了，不再出图')
  const third = beforeEdit.media.find((item) => item.role === 'page' && item.slot === 2)
  await desk.removeMedia(id, third.id)
  const rest = await run('desk_pictures', { draftId: id })
  assert.deepEqual(rest.slots, [2], '只补 4 张里缺的那一张')
  assert.ok(made.at(-1).slots.every((slot) => slot < 4), '旧的第 5–8 张不算缺图槽位')
  await desk.addMedia(id, { role: 'page', platform: 'xiaohongshu', slot: 2, data: png(9) })

  // 3 预览：只展示当前图数对应的 4 张。
  const view = await desk.draftView(id)
  assert.equal(view.pictures.xiaohongshu, 4)
  assert.equal(finalPreview(view).slides.length, 4)

  // 旧图还在稿子里（不删），只是不进当前发布包。
  assert.equal((await desk.draft(id)).media.filter((item) => item.role === 'page').length, 8)

  // 4 导出：包里只有 4 张图、4 条配图说明；发布包落盘也只有 4 个媒体文件。
  const pkg = platformPackage(view, 'xiaohongshu')
  assert.equal(pkg.media.length, 4)
  assert.ok(pkg.media.every((item) => item.role === 'attachment'))
  assert.equal(pkg.mediaOrder.length, 4)
  assert.equal((pkg.bodyMarkdown.match(/^\*\*\d+\. /gm) || []).length, 4)
  assert.equal(platformPackage(await desk.draft(id), 'xiaohongshu').media.length, 4, '不走 draftView 也按同一张数')
  const publisher = new PublisherStore(join(directory, 'packages'), { hub: () => undefined, approve: async () => false })
  const out = await publisher.prepare(pkg, localAccess(join(directory, 'media')))
  assert.equal(out.mediaCount, 4)
  const files = await readdir(join(out.directory, 'media'))
  assert.equal(files.length, 4)
})

test('平台默认 4 张：新稿的预览配图也按 4 张算，不回落小红书的 5 张', async () => {
  const { desk } = await setup()
  const base = await desk.openDraft({ title: '定个默认', platform: 'xiaohongshu' })
  await desk.setKind(base.id, 'xiaohongshu', { form: 'note' })
  await desk.setPictures(base.id, 'xiaohongshu', 4, { asDefault: true })
  const fresh = await desk.openDraft({ title: '新稿', platform: 'xiaohongshu' })
  await desk.setKind(fresh.id, 'xiaohongshu', { form: 'note' })
  const view = await desk.draftView(fresh.id)
  assert.equal(view.pictures.xiaohongshu, 4)
  assert.equal(finalPreview(view), null, '没有配图时成稿区保持空白')
})
