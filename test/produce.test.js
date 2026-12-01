/**
 * Production: pictures land on the draft by role and slot; packages are built
 * from the draft's own files; the WeChat draft goes through only for the
 * version the page confirmed.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { DeskStore } from '../src/desk.js'
import { makePictures, promptFor, wechatPackage, platformPackage } from '../src/produce.js'
import { PublisherStore } from '../src/publish/store.js'
import { localAccess } from '../src/local-access.js'

function png(seed = 1) {
  const ihdr = Buffer.alloc(25); ihdr.writeUInt32BE(13, 0); ihdr.write('IHDR', 4); ihdr.writeUInt32BE(10 + seed, 8); ihdr.writeUInt32BE(10, 12); ihdr[16] = 8; ihdr[17] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, deflateSync(Buffer.alloc(8 + seed))])
}
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.alloc(200)])

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'desk-prod-'))
  const desk = new DeskStore(dir)
  const prompts = []
  let n = 0
  const hub = {
    generateImage: async (r) => { prompts.push(r); n += 1; return { images: [{ buffer: png(n), mime: 'image/png' }], product: 'Seedream' } },
  }
  const d = await desk.openDraft({ title: '公众号一篇', platform: 'wechat' })
  await desk.saveVersion(d.id, 'wechat', { title: '咖啡因半衰期：下午三点后别喝', digest: '为什么下午的咖啡让你睡不着', markdown: '## 半衰期\n\n第一段正文，讲半衰期是什么。\n\n第二段正文，讲下午三点。\n\n## 怎么喝\n\n第三段正文，讲换低因。' })
  await desk.saveVersion(d.id, 'xiaohongshu', { title: '咖啡因小知识', body: '正文', pages: [{ heading: '封面' }, { heading: '半衰期', text: '五小时' }, { heading: '怎么喝', text: '上午喝' }] })
  return { dir, desk, hub, prompts, d }
}

test('pictures are made from the draft, in the right shape, and kept by role and slot', async () => {
  const { desk, hub, prompts, d } = await setup()
  await makePictures({ desk, hub, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [0, 1, 2] })
  assert.equal(prompts.length, 3)
  assert.ok(prompts.every((p) => p.ratio === '3:4'))
  assert.match(prompts[1].prompt, /大字「半衰期」/)
  await makePictures({ desk, hub, draftId: d.id, platform: 'wechat', role: 'cover' })
  assert.equal(prompts.at(-1).ratio, '21:9')
  assert.match(prompts.at(-1).prompt, /不要出现任何文字/)
  // Redoing a slot replaces it rather than piling up.
  await makePictures({ desk, hub, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [1] })
  const after = await desk.draft(d.id)
  assert.equal(after.media.filter((m) => m.role === 'page').length, 3)
  assert.equal(after.cover, null, 'a WeChat cover is not the current platform cover until the draft is on WeChat')
  await assert.rejects(makePictures({ desk, hub: {}, studio: null, draftId: d.id, platform: 'wechat', role: 'cover' }), { code: 'NO_IMAGE_SERVICE' })
  await assert.rejects(makePictures({ desk, hub, draftId: d.id, platform: 'douyin', role: 'cover' }), { code: 'NO_VERSION' })
})

test('配图只领取一次，同一任务的旧进度不能清掉新的一次领取', async () => {
  const { desk, d } = await setup()
  const status = { role: 'page', platform: 'xiaohongshu', total: 1, done: 0, error: '' }
  const outcomes = await Promise.allSettled(['first', 'second'].map(jobId => desk.setMaking(d.id, status, { claim: true, jobId })))
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
  assert.equal(outcomes.find(item => item.status === 'rejected').reason.code, 'BUSY')
  const holder = (await desk.draft(d.id)).making.jobId
  await desk.setMaking(d.id, null, { jobId: holder === 'first' ? 'second' : 'first' })
  assert.equal((await desk.draft(d.id)).making.jobId, holder)
  await desk.setMaking(d.id, null, { jobId: holder })
  assert.equal((await desk.draft(d.id)).making, null)
})

test('uploads are checked by their bytes, not their name', async () => {
  const { desk, d } = await setup()
  await assert.rejects(desk.addMedia(d.id, { role: 'cover', platform: 'wechat', data: Buffer.from('<svg/>') }), { code: 'BAD_MEDIA' })
  await assert.rejects(desk.addMedia(d.id, { role: 'video', platform: 'douyin', data: png() }), { code: 'BAD_MEDIA' })
  const m = await desk.addMedia(d.id, { role: 'cover', platform: 'wechat', data: jpeg() })
  assert.equal(m.mime, 'image/jpeg')
  const read = await desk.mediaBytes(d.id, m.id)
  assert.equal(read.data.length, jpeg().length)
})

test('the WeChat package places inline images through the article and requires a cover', async () => {
  const { desk, hub, d } = await setup()
  assert.throws(() => wechatPackage((desk.draft && { versions: { wechat: [] }, current: { wechat: -1 } })), { code: 'NO_VERSION' })
  assert.throws(() => wechatPackage(awaitSync(desk.draft(d.id))), { code: 'COVER_REQUIRED' })
  await makePictures({ desk, hub, draftId: d.id, platform: 'wechat', role: 'cover' })
  await makePictures({ desk, hub, draftId: d.id, platform: 'wechat', role: 'inline', slots: [0, 1] })
  const pkg = wechatPackage(await desk.draft(d.id))
  assert.equal(pkg.media[0].role, 'cover')
  assert.equal(pkg.media.filter((m) => m.role === 'body').length, 2)
  const order = pkg.bodyMarkdown.split('\n\n')
  assert.ok(order.findIndex((b) => b.startsWith('![](media:')) > 0, 'images sit after paragraphs, not at the top')
  assert.ok(!order[0].startsWith('!['))
})

test('a package is exported from the draft files; the confirmed version goes to the WeChat draft box once', async () => {
  const { dir, desk, hub, d } = await setup()
  await makePictures({ desk, hub, draftId: d.id, platform: 'wechat', role: 'cover' })
  await makePictures({ desk, hub, draftId: d.id, platform: 'wechat', role: 'inline', slots: [0] })
  const submitted = []
  const wxHub = {
    getPublishingCapabilities: async () => ({ supported: true, configured: true, draft: true, accounts: [{ id: 'wechat', label: '咖啡号', identity: 'a'.repeat(64) }] }),
    createPublishingDraft: async (r) => { submitted.push(r); return { status: 'draft', draftId: 'media-123', accountId: 'wechat' } },
  }
  const publisher = new PublisherStore(join(dir, 'packages'), { hub: () => wxHub, approve: async (review, access) => access.pageConfirmed === review.revision })
  const pkg = wechatPackage(await desk.draft(d.id))
  const view = await publisher.prepare(pkg, localAccess(join(dir, 'media')))
  assert.equal(view.status, 'prepared')
  const html = await readFile(join(view.directory, 'article.html'), 'utf8')
  assert.match(html, /咖啡因半衰期/)
  // Not confirmed for this version: nothing is sent.
  await assert.rejects(publisher.draft(view.id, view.revision, 'wechat', { ...localAccess(join(dir, 'media')), pageConfirmed: 'other' }), { code: 'NOT_CONFIRMED' })
  assert.equal(submitted.length, 0)
  const out = await publisher.draft(view.id, view.revision, 'wechat', { ...localAccess(join(dir, 'media')), pageConfirmed: view.revision })
  assert.equal(out.status, 'draft')
  assert.equal(submitted.length, 1)
  assert.equal(submitted[0].content.cover.mimeType, 'image/png')
  // Asking again for the same version does not create a second draft.
  await publisher.draft(view.id, view.revision, 'wechat', { ...localAccess(join(dir, 'media')), pageConfirmed: view.revision })
  assert.equal(submitted.length, 1)
  // Files outside the desk's media folder cannot be read through this access.
  await assert.rejects(localAccess(join(dir, 'media')).fs.readBytes('/etc/hosts'), { code: 'FS_DENIED' })
})

test('Douyin and Xiaohongshu packages carry the cover, the pages in order and the finished video', async () => {
  const { desk, hub, d } = await setup()
  await makePictures({ desk, hub, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [2, 0, 1] })
  const x = platformPackage(await desk.draft(d.id), 'xiaohongshu')
  assert.deepEqual(x.mediaOrder, ['第 1 张：封面', '第 2 张：半衰期', '第 3 张：怎么喝'])
  assert.equal(promptFor(await desk.draft(d.id), (await desk.draft(d.id)).versions.xiaohongshu[0], { role: 'page', slot: 2, platform: 'xiaohongshu' }).includes('怎么喝'), true)
})

// Small helper for the synchronous-throw assertion above.
function awaitSync(p) { let v; p.then((x) => { v = x }); return new Proxy({}, { get: (_t, k) => (v ? v[k] : k === 'versions' ? { wechat: [{ body: { markdown: 'x', title: 't' } }] } : k === 'current' ? { wechat: 0 } : k === 'media' ? [] : undefined) }) }

test('the same picture in two slots keeps two records', async () => {
  const { desk, d } = await setup()
  const a = await desk.addMedia(d.id, { role: 'inline', platform: 'wechat', slot: 0, data: jpeg() })
  const b = await desk.addMedia(d.id, { role: 'inline', platform: 'wechat', slot: 1, data: jpeg() })
  assert.notEqual(a.id, b.id)
  assert.equal((await desk.draft(d.id)).media.length, 2)
})

test('the WeChat layout style chosen on the page is the one in the exported and submitted HTML', async () => {
  const { dir, desk, hub, d } = await setup()
  await makePictures({ desk, hub, draftId: d.id, platform: 'wechat', role: 'cover' })
  await assert.rejects(desk.setTheme(d.id, 'neon'), { code: 'BAD_THEME' })
  await desk.setTheme(d.id, 'ink')
  const pkg = wechatPackage(await desk.draft(d.id))
  assert.equal(pkg.theme, 'ink')
  const publisher = new PublisherStore(join(dir, 'packages'), { hub: () => ({}), approve: async () => false })
  const view = await publisher.prepare({ ...pkg, bodyMarkdown: pkg.bodyMarkdown + '\n\n> 一句引用\n\n**重点**' }, localAccess(join(dir, 'media')))
  const html = await readFile(join(view.directory, 'article.html'), 'utf8')
  assert.match(html, /color: #1f4e79/, 'ink headings')
  assert.match(html, /<strong style="font-weight: bold; color: #1f4e79;">重点<\/strong>/)
  assert.ok(!/class=/.test(html), 'only inline styles survive the WeChat editor')
  // A different style is a different version: an old confirmation cannot carry over.
  await desk.setTheme(d.id, 'plain')
  const again = await publisher.prepare({ ...wechatPackage(await desk.draft(d.id)), packageId: view.id }, localAccess(join(dir, 'media')))
  assert.notEqual(again.revision, view.revision)
})

test('with the image workbench installed, pictures are made there and named after the draft', async () => {
  const { desk, hub, d, prompts } = await setup()
  const asked = []
  const studio = { version: 2, generate: async (r) => { asked.push(r); return { images: [{ buffer: png(9), mime: 'image/png' }], product: 'Seedream' } } }
  const [m] = await makePictures({ desk, hub, studio, draftId: d.id, platform: 'wechat', role: 'cover' })
  assert.equal(prompts.length, 0, 'the key service is not called directly')
  assert.match(asked[0].project, /^自媒体 · /)
  assert.equal(asked[0].ratio, '21:9')
  assert.equal(asked[0].caller, '自媒体工作台')
  assert.equal(asked[0].projectId, d.id)
  assert.equal(asked[0].projectKey, 'wechat')
  assert.equal(asked[0].sourceTitle, (await desk.draft(d.id)).title)
  assert.match(m.source, /^生图工作台/)
})

test('a finished film from the video workbench is copied into the draft once and can be read in pieces', async () => {
  const { dir, desk, d } = await setup()
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(1200, 7)])
  const { writeFile } = await import('node:fs/promises')
  const film = join(dir, 'film.mp4'); await writeFile(film, mp4)
  await desk.noteVideo(d.id, { studio: 'talking-head', project: '' })
  await desk.noteVideo(d.id, { studio: 'talking-head', project: 'clip-1' })
  assert.equal((await desk.draft(d.id)).videoJob.project, 'clip-1')
  const { collectFilm } = await import('../src/produce.js')
  const vw = { version: 5, latestFilm: async ({ studio, project }) => (studio === 'talking-head' && project === 'clip-1' ? { file: film, mime: 'video/mp4', label: '口播成片', createdAt: 't1', bytes: mp4.length } : null) }
  {
    assert.equal((await collectFilm(desk, d.id, {})).waiting, true, 'no video workbench: keeps waiting')
    const first = await collectFilm(desk, d.id, vw)
    assert.equal(first.arrived, true)
    const again = await collectFilm(desk, d.id, vw)
    assert.ok(!again.arrived, 'the same film is not copied twice')
    const draft = await desk.draft(d.id)
    assert.equal(draft.media.filter((m) => m.role === 'video').length, 1)
    const v = draft.media.find((m) => m.role === 'video')
    const part = await desk.mediaChunk(d.id, v.id, 0, 500)
    assert.equal(part.size, mp4.length); assert.equal(part.next, 500)
    await desk.saveVersion(d.id, 'douyin', { title: '咖啡因', shots: [{ line: '下午三点后别喝' }, { line: '换低因' }] })
    const pkg = platformPackage(await desk.draft(d.id), 'douyin')
    assert.ok(pkg.media.some((m) => m.id === v.id), 'the Douyin package carries the film')
  }
})


test('图文承诺最多18张时，一批不会在第9张静默截断', async () => {
  const {desk, hub, d, prompts} = await setup()
  const pages = Array.from({length:18}, (_,i) => ({heading:'第'+(i+1)+'页',text:'正文'}))
  await desk.saveVersion(d.id, 'xiaohongshu', {title:'十八页',text:'正文',pages})
  const made = await makePictures({desk,hub,draftId:d.id,platform:'xiaohongshu',role:'page',slots:pages.map((_,i)=>i)})
  assert.equal(made.length,18)
  const saved = (await desk.draft(d.id)).media.filter(x=>x.platform==='xiaohongshu'&&x.role==='page')
  assert.deepEqual(saved.map(x=>x.slot).sort((a,b)=>a-b), pages.map((_,i)=>i))
})
