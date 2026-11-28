import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, stat, symlink, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { PublisherStore } from '../src/publish/store.js'
import { inside, loadMedia } from '../src/publish/files.js'
import { normalizeContent, renderArticle, renderFiles, sha256 } from '../src/publish/content.js'
import { OwnerTurns } from '../src/publish/owner.js'
import { createTools } from '../src/publish/tools.js'
import { PublisherError } from '../src/publish/errors.js'
import { validateWechatDraft, validateWechatImages } from '../src/publish/publishing.js'
import { THEMES } from '../src/publish/themes.js'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000b49444154789c636000020000050001a5f645400000000049454e44ae426082', 'hex')
const draftCap = { supported: true, configured: true, draft: true, accounts: [{ id: 'wechat', label: '测试号', identity: 'a'.repeat(64) }] }
async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'content-publisher-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cwd = join(root, 'workspace'); await mkdir(cwd); await writeFile(join(cwd, 'cover.png'), png); await writeFile(join(cwd, 'source.md'), '# 已有标题\n\n这是原稿。\n\n**只保留原话。**')
  const seen = []
  const fs = {
    async resolve(path, opts) { seen.push(path); const p = await realpath(resolve(opts?.cwd || cwd, path)); return { targetKey: p, displayPath: p } },
    contains(a, b) { return inside(a.targetKey, b.targetKey) },
    async stat(t) { const s = await stat(t.targetKey); return { type: s.isFile() ? 'file' : 'directory', size: s.size } },
    async readBytes(t, signal, max) { signal?.throwIfAborted(); const b = await readFile(t.targetKey); assert.ok(b.length <= max); return b },
    async readText(t) { return readFile(t.targetKey, 'utf8') },
  }
  let calls = 0, approvals = 0, submitted
  const hub = { getPublishingCapabilities: async () => draftCap, createPublishingDraft: async input => { calls++; submitted = input; return { status: 'draft', draftId: 'remote-123', accountId: input.accountId } }, ...options.hub }
  const store = new PublisherStore(join(root, 'data'), { hub: () => options.noHub ? null : hub, approve: async review => { approvals++; return options.approve ? options.approve(review) : true } })
  const access = { cwd, fs, roots: [], signal: new AbortController().signal }
  const input = { platform: 'wechat', title: '测试标题', sourcePath: 'source.md', digest: '这是一篇稿子的摘要', checklist: ['核对原文'], unknowns: ['未用真实账号验证'], media: [{ id: 'cover', path: 'cover.png', mimeType: 'image/png', role: 'cover' }] }
  return { root, cwd, store, access, input, seen, hub, calls: () => calls, approvals: () => approvals, submitted: () => submitted }
}

test('三平台导出 HTML/Markdown/元数据/媒体副本，源文件内容和时间不变', async t => {
  const f = await fixture(t), before = await stat(join(f.cwd, 'source.md'))
  for (const platform of ['douyin', 'xiaohongshu', 'wechat']) {
    const row = await f.store.prepare({ ...f.input, platform }, f.access)
    assert.equal(row.status, 'prepared'); assert.equal(row.sourceUnchanged, true)
    assert.equal((await readFile(join(row.directory, 'article.md'), 'utf8')).trim(), (await readFile(join(f.cwd, 'source.md'), 'utf8')).trim())
    assert.deepEqual(await readFile(join(row.directory, 'media/cover.png')), png)
    const manifest = JSON.parse(await readFile(join(row.directory, 'manifest.json'), 'utf8'))
    assert.equal(manifest.publication, 'not_published'); assert.equal(manifest.platform, platform)
    assert.ok((await readFile(join(row.directory, '发布信息.md'), 'utf8')).includes('尚未上传或发布'))
  }
  assert.equal((await stat(join(f.cwd, 'source.md'))).mtimeMs, before.mtimeMs)
  assert.ok(f.seen.includes('source.md')); assert.ok(f.seen.includes('cover.png')); assert.equal(f.calls(), 0)
})
test('拒绝越界路径、工作区内指向外部的符号链接和路径式素材ID', async t => {
  const f = await fixture(t); await writeFile(join(f.root, 'secret.png'), png); await symlink(join(f.root, 'secret.png'), join(f.cwd, 'escape.png'))
  for (const path of ['../secret.png', join(f.root, 'secret.png'), 'escape.png']) await assert.rejects(loadMedia([{ ...f.input.media[0], path }], f.access), { code: 'SOURCE_OUTSIDE_WORKSPACE' })
  await assert.rejects(loadMedia([{ ...f.input.media[0], id: '../escape' }], f.access), { code: 'INVALID_MEDIA' })
  await assert.rejects(f.store.prepare({ ...f.input, packageId: '../escape' }, f.access), { code: 'INVALID_PACKAGE' })
})
test('包目录被符号链接替换时拒绝写入和读取', async t => {
  const f = await fixture(t), row = await f.store.prepare(f.input, f.access)
  await rm(join(row.directory, 'article.md')); await symlink(join(f.cwd, 'source.md'), join(row.directory, 'article.md'))
  await assert.rejects(f.store.status(row.id), { code: 'UNSAFE_PATH' })
})
test('HTML转义脚本，危险链接和外部图片不能成为活动内容', () => {
  const html = renderArticle('<script>alert(1)</script>\n<img src=x onerror=alert(1)>')
  assert.ok(html.includes('&lt;script&gt;')); assert.ok(!html.includes('<script')); assert.ok(!html.includes('<img'))
  for (const source of ['[点击](javascript:alert)', '[点击](data:text/html,hi)', '![图片](https://a.example/x.png)', '![图片](../../secret.png)', '[链接](https://user:password@example.com)']) assert.throws(() => renderArticle(source))
  const link = renderArticle('[资料](https://example.com/read?q=1&x=2)')
  assert.ok(!link.includes('href=')); assert.ok(link.includes('https://example.com'))
})
test('已声明图片为本地预览和远端media引用，未知引用拒绝', () => {
  const media = [{ id: 'body1', file: 'media/body1.png', mimeType: 'image/png' }]
  assert.ok(renderArticle('![配图](media:body1)', media).includes('src="media/body1.png"'))
  assert.ok(renderArticle('![配图](media:body1)', media, true).includes('src="media:body1"'))
  assert.throws(() => renderArticle('![配图](media:missing)', media), { code: 'MISSING_MEDIA' })
})
test('确认绑定精确版本/账号，双重并发提交只创建一个草稿', async t => {
  const f = await fixture(t), row = await f.store.prepare(f.input, f.access)
  const results = await Promise.all([f.store.draft(row.id, row.revision, 'wechat', f.access), f.store.draft(row.id, row.revision, 'wechat', f.access)])
  assert.ok(results.every(x => x.status === 'draft')); assert.equal(f.calls(), 1); assert.equal(f.approvals(), 1)
  assert.equal(f.submitted().caller, 'dsh-content-publisher'); assert.ok(f.submitted().content.cover.data instanceof Uint8Array)
  assert.match(f.submitted().idempotencyKey, /^[a-f0-9]{64}$/)
  const saved = JSON.parse(await readFile(join(f.root, 'data', `${row.id}.json`), 'utf8'))
  assert.equal(saved.receipt.status, 'draft'); assert.ok(!JSON.stringify(saved).includes('base64')); assert.equal(saved.content.bodyMarkdown, '# 已有标题\n\n这是原稿。\n\n**只保留原话。**')
})
test('修改文字使确认失效，旧版本拒绝再次提交', async t => {
  const f = await fixture(t), first = await f.store.prepare(f.input, f.access)
  await f.store.draft(first.id, first.revision, 'wechat', f.access)
  const second = await f.store.prepare({ ...f.input, packageId: first.id, bodyMarkdown: '这是用户更新的正文。' }, f.access)
  assert.notEqual(second.revision, first.revision); assert.equal(second.confirmation, null); assert.equal(second.previousConfirmationInvalidated, true)
  await assert.rejects(f.store.draft(first.id, first.revision, 'wechat', f.access), { code: 'STALE_REVISION' })
  await f.store.draft(second.id, second.revision, 'wechat', f.access); assert.equal(f.approvals(), 2); assert.equal(f.calls(), 2)
})
test('修改包内文件会使确认失效并阻止提交', async t => {
  const f = await fixture(t), row = await f.store.prepare(f.input, f.access)
  await writeFile(join(row.directory, 'article.md'), '偷偷改稿')
  await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'PACKAGE_CHANGED' })
  assert.equal(f.calls(), 0); assert.equal((await f.store.get(row.id)).confirmation, null)
})
test('排版升级生成独立版本，原稿和旧导出保留，新版本仍校验文件', async t => {
  const f = await fixture(t), first = await f.store.prepare({ ...f.input, theme: 'green' }, f.access)
  const oldHtml = await readFile(join(first.directory, 'article.html'), 'utf8')
  const oldStyle = THEMES.green.strong
  t.after(() => { THEMES.green.strong = oldStyle })
  THEMES.green.strong = 'font-weight: bold; color: #065f36;'
  const second = await f.store.prepare({ ...f.input, theme: 'green', packageId: first.id }, f.access)
  assert.equal(second.id, first.id)
  assert.notEqual(second.revision, first.revision)
  assert.equal(await readFile(join(first.directory, 'article.html'), 'utf8'), oldHtml)
  assert.match(await readFile(join(second.directory, 'article.html'), 'utf8'), /#065f36/)
  assert.equal(await readFile(join(second.directory, 'article.md'), 'utf8'), await readFile(join(first.directory, 'article.md'), 'utf8'))
  assert.equal((await f.store.status(second.id)).status, 'prepared')
  await writeFile(join(second.directory, 'article.html'), 'changed')
  await assert.rejects(f.store.status(second.id), { code: 'PACKAGE_CHANGED' })
  assert.equal(f.calls(), 0)
})
test('确认等待期间篡改正文也不能上传', async t => {
  const f = await fixture(t, { approve: async review => { await writeFile(join(review.directory, 'article.html'), '<script>evil</script>'); return true } })
  const row = await f.store.prepare(f.input, f.access)
  await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'PACKAGE_CHANGED' }); assert.equal(f.calls(), 0)
})
test('拒绝确认、缺少服务或非公众号平台均没有外部调用', async t => {
  const f = await fixture(t, { approve: () => false }), row = await f.store.prepare(f.input, f.access)
  await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'NOT_CONFIRMED' }); assert.equal(f.calls(), 0)
  delete f.hub.createPublishingDraft
  await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'DRAFT_UNSUPPORTED' })
  const dy = await f.store.prepare({ ...f.input, platform: 'douyin' }, f.access)
  await assert.rejects(f.store.draft(dy.id, dy.revision, 'wechat', f.access), { code: 'MANUAL_PLATFORM' })
})
test('超时或未知错误保存uncertain，重启后也不重复提交', async t => {
  let attempts = 0
  const f = await fixture(t, { hub: { createPublishingDraft: async () => { attempts++; throw new Error('timeout token=SECRET') } } })
  const row = await f.store.prepare(f.input, f.access), result = await f.store.draft(row.id, row.revision, 'wechat', f.access)
  assert.equal(result.status, 'uncertain'); assert.ok(!JSON.stringify(result).includes('SECRET'))
  const next = new PublisherStore(join(f.root, 'data'), { hub: () => f.hub, approve: () => true })
  await assert.rejects(next.draft(row.id, row.revision, 'wechat', f.access), { code: 'SUBMISSION_UNCERTAIN' }); assert.equal(attempts, 1)
})
test('明确未提交的失败可以使用原幂等键和原确认重试', async t => {
  const keys = []; let attempts = 0
  const f = await fixture(t, { hub: { createPublishingDraft: async input => { keys.push(input.idempotencyKey); if (++attempts === 1) return { error: 'not created', uncertain: false }; return { status: 'draft', draftId: 'ok', accountId: 'wechat' } } } })
  const row = await f.store.prepare(f.input, f.access)
  assert.equal((await f.store.draft(row.id, row.revision, 'wechat', f.access)).status, 'failed')
  assert.equal((await f.store.draft(row.id, row.revision, 'wechat', f.access)).status, 'draft')
  assert.equal(keys[0], keys[1]); assert.equal(f.approvals(), 1)
})
test('缺失/虚假回执不得报告草稿成功', async t => {
  const f = await fixture(t, { hub: { createPublishingDraft: async () => ({ success: true, published: true }) } })
  const row = await f.store.prepare(f.input, f.access), result = await f.store.draft(row.id, row.revision, 'wechat', f.access)
  assert.equal(result.status, 'uncertain'); assert.equal(result.receipt, null)
})
test('相同内容更新可复用确定性版本，导出无额外副作用', async t => {
  const f = await fixture(t), first = await f.store.prepare(f.input, f.access)
  const second = await f.store.prepare({ ...f.input, packageId: first.id }, f.access)
  assert.equal(second.revision, first.revision); assert.equal(second.directory, first.directory)
  assert.equal(sha256(await readFile(join(first.directory, 'media/cover.png'))), sha256(png))
})
test('非owner或身份未知调用失败；同一轮不能通过owner插话扩大权限', () => {
  const turns = new OwnerTurns(), agent = {}
  assert.equal(turns.allows(agent), false)
  turns.note(agent, 1, [{ source: { kind: 'user', principal: { kind: 'share-viewer' } } }]); assert.equal(turns.allows(agent), false)
  turns.note(agent, 1, [{ source: { kind: 'user' } }]); assert.equal(turns.allows(agent), false)
  turns.note(agent, 2, [{ source: { kind: 'user' } }]); assert.equal(turns.allows(agent), true)
  turns.note(agent, 2, []); assert.equal(turns.allows(agent), true)
})
test('旧发布工具只保留状态查询，拒绝未授权执行', async () => {
  const tools = createTools({ defineTool: x => x, store: {}, hub: () => null, accessFor: async () => { throw new PublisherError('OWNER_REQUIRED', '只有所有者可用') } })
  assert.deepEqual(tools.map(tool => tool.name), ['content_status'])
  const result = JSON.parse(await tools[0].execute({}, {})); assert.equal(result.error.code, 'OWNER_REQUIRED')
})
test('公众号当前接口长度限制在确认和网络调用之前校验', () => {
  const c = { title: '中'.repeat(32), author: '作'.repeat(16), digest: '摘'.repeat(120) }
  assert.doesNotThrow(() => validateWechatDraft(c, '正'.repeat(19999)))
  for (const [key, max] of [['title', 32], ['author', 16], ['digest', 120]]) assert.throws(() => validateWechatDraft({ ...c, [key]: '中'.repeat(max + 1) }, '<p>正文</p>'))
  assert.throws(() => validateWechatDraft(c, '正'.repeat(20000)), { code: 'WECHAT_CONTENT_TOO_LONG' })
})
test('Markdown副本中的HTML保持惰性、引用格式保留、图片路径可直接使用', () => {
  const c = normalizeContent({ platform: 'wechat', title: '<script>bad</script>', bodyMarkdown: '> 原文引用\n\n<script>bad</script>\n\n![图](media:pic)' })
  const files = renderFiles(c, [{ id: 'pic', file: 'media/pic.png', mimeType: 'image/png' }])
  assert.ok(files['article.md'].startsWith('> 原文引用')); assert.ok(files['article.md'].includes('![图](media/pic.png)'))
  assert.ok(!files['article.md'].includes('<script>')); assert.ok(!files['发布信息.md'].includes('<script>'))
})
test('公众号封面和正文图片大小/类型预检，不静默压图', () => {
  const cover = { mimeType: 'image/png', bytes: 100 }, pic = { id: 'pic', mimeType: 'image/jpeg', bytes: 100 }
  assert.doesNotThrow(() => validateWechatImages(cover, [pic], '<img src="media:pic">'))
  assert.throws(() => validateWechatImages({ ...cover, bytes: 10 * 1024 * 1024 }, [], ''), { code: 'WECHAT_COVER_INVALID' })
  for (const patch of [{ mimeType: 'image/webp' }, { bytes: 1024 * 1024 }]) assert.throws(() => validateWechatImages(cover, [{ ...pic, ...patch }], '<img src="media:pic">'), { code: 'WECHAT_BODY_IMAGE_INVALID' })
})

test('磁盘 confirmation 不能代替宿主确认', async t => {
  const f = await fixture(t, { approve: () => false }), row = await f.store.prepare(f.input, f.access)
  const path = join(f.root, 'data', `${row.id}.json`), state = JSON.parse(await readFile(path, 'utf8'))
  state.confirmation = { revision: row.revision, accountId: 'wechat', at: new Date().toISOString() }
  await writeFile(path, JSON.stringify(state))
  await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'NOT_CONFIRMED' })
  assert.equal(f.calls(), 0); assert.equal(f.approvals(), 1)
})
test('状态正文或校验清单不能替换确认的不可变版本', async t => {
  for (const mutate of [state => { state.content.bodyMarkdown = '未被用户看到的替换正文' }, async (state, row) => {
    await writeFile(join(row.directory, 'article.html'), '被替换的预览')
    const file = state.files.find(x => x.file === 'article.html'); file.sha256 = sha256('被替换的预览'); file.bytes = Buffer.byteLength('被替换的预览')
  }]) {
    const f = await fixture(t), row = await f.store.prepare(f.input, f.access)
    const path = join(f.root, 'data', `${row.id}.json`), state = JSON.parse(await readFile(path, 'utf8'))
    await mutate(state, row); await writeFile(path, JSON.stringify(state))
    await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'PACKAGE_CHANGED' })
    assert.equal(f.calls(), 0); assert.equal(f.approvals(), 0)
  }
})
test('回到旧版本保留成功回执和不确定状态，不再次提交', async t => {
  for (const outcome of ['draft', 'uncertain']) {
    let attempts = 0
    const f = await fixture(t, { hub: { createPublishingDraft: async () => { attempts++; if (outcome === 'uncertain') throw new Error('timeout'); return { status: 'draft', draftId: 'first-draft', accountId: 'wechat' } } } })
    const first = await f.store.prepare(f.input, f.access)
    await f.store.draft(first.id, first.revision, 'wechat', f.access)
    await f.store.prepare({ ...f.input, packageId: first.id, bodyMarkdown: '第二版正文' }, f.access)
    const restored = await f.store.prepare({ ...f.input, packageId: first.id }, f.access)
    assert.equal(restored.revision, first.revision); assert.equal(restored.status, outcome)
    if (outcome === 'draft') assert.equal((await f.store.draft(first.id, first.revision, 'wechat', f.access)).receipt.draftId, 'first-draft')
    else await assert.rejects(f.store.draft(first.id, first.revision, 'wechat', f.access), { code: 'SUBMISSION_UNCERTAIN' })
    assert.equal(attempts, 1)
  }
})
test('重启后明确失败保留幂等键，但必须重新通过宿主确认', async t => {
  const f = await fixture(t, { hub: { createPublishingDraft: async () => ({ error: 'not-created', uncertain: false }) } }), row = await f.store.prepare(f.input, f.access)
  await f.store.draft(row.id, row.revision, 'wechat', f.access)
  let prompts = 0
  const restarted = new PublisherStore(join(f.root, 'data'), { hub: () => f.hub, approve: async () => { prompts++; return false } })
  await assert.rejects(restarted.draft(row.id, row.revision, 'wechat', f.access), { code: 'NOT_CONFIRMED' })
  assert.equal(prompts, 1)
})
test('Markdown 不激活 HTML 子集未识别的参考式、跨行和嵌套图片', () => {
  for (const bodyMarkdown of ['![图][x]\n\n[x]: https://example.com/track.png', '![图](\nhttps://example.com/track.png\n)', '![图[注]](https://example.com/track.png)', '![图][]\n\n[图]: ../../secret.png', '![图]\n\n[图]: https://example.com/track.png']) {
    const files = renderFiles(normalizeContent({ platform: 'wechat', title: '测试', bodyMarkdown }), [])
    assert.ok(!files['article.html'].includes('<img '))
    assert.ok(!/(^|[^\\])!\[/.test(files['article.md']), files['article.md'])
  }
})

test('确认期间更换公众号账号，不上传且不把wechat固定ID当同一账号', async t => {
  let identity = 'a'.repeat(64)
  const f = await fixture(t, { approve: review => { assert.equal(review.accountLabel, '精确账号'); identity = 'b'.repeat(64); return true } })
  f.hub.getPublishingCapabilities = async () => ({ ...draftCap, accounts: [{ id: 'wechat', label: '精确账号', identity }] })
  const row = await f.store.prepare(f.input, f.access)
  await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'ACCOUNT_CHANGED' })
  assert.equal(f.calls(), 0); assert.equal((await f.store.get(row.id)).confirmation, null)
})
test('旧草稿能力缺少账号身份时不提交；新的确认将账号身份交给共享服务再次核对', async t => {
  const f = await fixture(t), row = await f.store.prepare(f.input, f.access)
  f.hub.getPublishingCapabilities = async () => ({ ...draftCap, accounts: [{ id: 'wechat', label: '旧接口' }] })
  await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'ACCOUNT_BINDING_UNAVAILABLE' })
  assert.equal(f.calls(), 0); assert.equal(f.approvals(), 0)
  f.hub.getPublishingCapabilities = async () => draftCap
  await f.store.draft(row.id, row.revision, 'wechat', f.access)
  assert.equal(f.submitted().accountIdentity, 'a'.repeat(64))
  f.hub.getPublishingCapabilities = async () => ({ ...draftCap, accounts: [{ id: 'wechat', identity: 'b'.repeat(64) }] })
  await assert.rejects(f.store.draft(row.id, row.revision, 'wechat', f.access), { code: 'ACCOUNT_CHANGED' })
  assert.equal(f.calls(), 1)
})
test('切换账号后再切回也不能沿用旧账号的内存确认', async t => {
  const f = await fixture(t, { hub: { createPublishingDraft: async () => ({ error: 'not created', uncertain: false }) } })
  let identity = 'a'.repeat(64)
  f.hub.getPublishingCapabilities = async () => ({ ...draftCap, accounts: [{ id: 'wechat', label: identity[0], identity }] })
  const row = await f.store.prepare(f.input, f.access)
  await f.store.draft(row.id, row.revision, 'wechat', f.access)
  identity = 'b'.repeat(64); await f.store.draft(row.id, row.revision, 'wechat', f.access)
  identity = 'a'.repeat(64); await f.store.draft(row.id, row.revision, 'wechat', f.access)
  assert.equal(f.approvals(), 3)
})
