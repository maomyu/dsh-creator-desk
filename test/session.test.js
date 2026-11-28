import test from 'node:test'
import assert from 'node:assert/strict'
import { createDock } from '../src/dock.js'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore, kickoffOf } from '../src/desk.js'
import { hypitBrief, originOf } from '../src/flow.js'

test('a silent conversation starts working: drafts and breakdowns kick off, the assistant does not', () => {
  assert.equal(kickoffOf(null), '')
  assert.equal(kickoffOf({ kind: 'desk', title: '助理' }), '')
  assert.match(kickoffOf({ kind: 'study', title: '冷萃', sample: { form: 'video' } }), /上传原视频/)
  assert.match(kickoffOf({ kind: 'study', title: '冷萃', sample: { form: 'image' } }), /上传原图/)
  assert.match(kickoffOf({ kind: 'study', title: '冷萃', breakdown: { hook: 'x' } }), /已经拆完了/)
  assert.equal(kickoffOf({ title: '冷萃', current: { douyin: -1 }, source: { title: 'x' } }), '写这篇：「冷萃」（来自爆款雷达的选题卡）')
  assert.match(kickoffOf({ title: '冷萃', current: { douyin: -1 }, link: 'https://x' }), /参考我记下的链接/)
  assert.match(kickoffOf({ title: '冷萃', current: { douyin: 0 } }), /^接着写「冷萃」/, 'a written draft carries on')
  assert.match(kickoffOf({ title: '冷萃', current: {}, chats: [{ sessionId: 's' }] }), /^接着写/, 'an old panel chat carries on from its gist')
  assert.match(kickoffOf({ title: '冷萃', current: {}, earlier: '用户：…' }), /^接着写/)
  assert.equal(kickoffOf({ title: 'x'.repeat(40), current: {} }), `写这篇：「${'x'.repeat(24)}」`)
  // The original link goes whole, query string and all.
  const xhs = 'https://www.xiaohongshu.com/explore/6650a1b2000000001e01abcd?xsec_token=ABx1-_yZ%3D&xsec_source=pc_search'
  assert.ok(kickoffOf({ kind: 'study', title: '冷萃', sample: { form: 'image', url: xhs } }).endsWith(`\n原链接：${xhs}`))
  assert.ok(kickoffOf({ title: '冷萃', current: {}, source: { title: 'x', sources: [{ title: 'a' }, { url: xhs }] } }).endsWith(`\n原链接：${xhs}`))
  assert.ok(kickoffOf({ title: '冷萃', current: {}, link: xhs }).endsWith(`\n原链接：${xhs}`))
  assert.ok(!kickoffOf({ title: '冷萃', current: {} }).includes('原链接'))
})

test('a sample link keeps every query parameter from the radar to the breakdown', async () => {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-link-')))
  const xhs = 'https://www.xiaohongshu.com/explore/6650a1b2000000001e01abcd?xsec_token=ABx1-_yZ%3D&xsec_source=pc_search'
  const dy = 'https://www.douyin.com/video/7380000000000000000?previous_page=app_code_link&share_token=a%2Fb'
  const a = await desk.openStudy({ title: '图文', url: xhs, platform: 'xiaohongshu', form: 'image' })
  const b = await desk.openStudy({ title: '视频', url: dy, platform: 'douyin', form: 'video' })
  assert.equal((await desk.draft(a.id)).sample.url, xhs)
  assert.equal((await desk.draft(b.id)).sample.url, dy)
  assert.ok(kickoffOf(await desk.draft(a.id)).includes(xhs))
})

test('从零新开保留选题和完整链接，旧稿与新对话分开', async () => {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-restart-')))
  const link = 'https://www.xiaohongshu.com/explore/abc?xsec_token=a%2Fb%3D&xsec_source=app_share'
  const study = await desk.openStudy({ title: '参考片', url: link, platform: 'xiaohongshu', form: 'video' })
  const idea = await desk.saveTopic({ title: '我的选题', outline: ['演示页面', '展示结果'], studyId: study.id }, [{ url: link, platform: 'xiaohongshu', form: 'video' }])
  const previous = await desk.openDraft({ ideaId: idea.id })
  await desk.saveVersion(previous.id, 'xiaohongshu', { form: 'video', way: 'clone', title: '旧口播标题', shots: [{ line: '旧稿第一段' }, { line: '旧稿第二段' }] })
  await desk.setFinal(previous.id, 'xiaohongshu')
  await desk.setSession(previous.id, 'old-draft-session')
  await desk.schedule({ draftId: previous.id, platform: 'xiaohongshu', at: '2026-12-01T09:00:00+08:00' })
  await desk.update(state => {
    const old = state.drafts.find(d => d.id === previous.id)
    old.earlier = '旧的讨论内容'
    old.uploadAsk = { platform: 'xiaohongshu', kind: 'video' }
    old.remake = { xiaohongshu: { project: '旧项目' } }
    old.refs.xiaohongshu = { name: '旧原片', shots: [{ line: '旧逐字稿' }] }
  })
  const snapshot = await desk.draftView(previous.id)
  const fresh = await desk.restartDraft(previous.id, { platform: 'douyin', form: 'video' })
  assert.notEqual(fresh.id, previous.id)
  assert.equal(fresh.title, '我的选题')
  assert.equal(fresh.source.sources[0].url, link)
  assert.deepEqual(fresh.kinds, { douyin: { form: 'video' } })
  assert.equal(fresh.sessionId, undefined)
  for (const key of ['earlier', 'uploadAsk', 'remake']) assert.equal(fresh[key], undefined)
  for (const key of ['finals', 'refs', 'plans']) assert.deepEqual(fresh[key], {})
  assert.ok(Object.values(fresh.versions).every(versions => !versions.length))
  assert.equal((await desk.draftView(fresh.id)).schedule.length, 0)
  assert.deepEqual(await desk.draftView(previous.id), snapshot)
  assert.equal((await desk.openDraft({ ideaId: idea.id })).id, fresh.id)
  await desk.setSession(fresh.id, 'fresh-draft-session')
  assert.equal(desk.sessionOwner('old-draft-session'), previous.id)
  assert.equal(desk.sessionOwner('fresh-draft-session'), fresh.id)
})

test('refreshed sample links reach the existing breakdown, idea, and draft without losing access parameters', async () => {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-refresh-link-')))
  const base = 'https://www.xiaohongshu.com/explore/a123'
  const updated = base + '?xsec_token=new%3D&xsec_source=pc_search'
  const sample = { platform: 'xiaohongshu', evidenceId: 'sample-link', itemId: 'a123', title: '图文样本', form: 'image' }
  const initial = await desk.openStudy({ ...sample, url: base })
  const idea = await desk.saveTopic({ title: '写一篇', outline: ['备料', '步骤'], studyId: initial.id }, [{ ...sample, url: base }])
  const draft = await desk.openDraft({ ideaId: idea.id })
  assert.equal((await desk.openStudy({ ...sample, url: updated })).id, initial.id)
  await desk.openStudy({ ...sample, url: base })
  assert.equal((await desk.draft(initial.id)).source.sources[0].url, updated)
  assert.equal((await desk.overview()).ideas.find((item) => item.id === idea.id).topic.sources[0].url, updated)
  assert.ok(kickoffOf(await desk.draft(draft.id)).endsWith(updated))
})

test('successive radar batches keep their own sample ordering and leave the assistant separate', async () => {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-radar-batches-')))
  const first = await desk.batchFor([{ title: '样本 A' }, { title: '样本 B' }], '第一批')
  const second = await desk.batchFor([{ title: '样本 C' }], '第二批')
  assert.notEqual(first.id, second.id)
  assert.deepEqual((await desk.draft(first.id)).batch.map((item) => item.title), ['样本 A', '样本 B'])
  assert.deepEqual((await desk.draft(second.id)).batch.map((item) => item.title), ['样本 C'])
  const assistant = await desk.assistant()
  const overview = await desk.overview()
  assert.equal(overview.assistantId, assistant.id)
  assert.equal(overview.drafts.length, 0)
})

test('opening a saved workbench session refreshes a stale DSH catalog without replacing the session', async () => {
  const oldId = 'session-existing'
  const attempts = []
  let mounted
  let refreshed = false
  const dock = createDock({
    sessions: { refresh: async () => { refreshed = true } },
    sidebarRight: { mounted: { getSnapshot: () => mounted } },
    uiWorkspace: { openSession(id) {
      attempts.push(id)
      if (!refreshed) throw new Error(`sessions.retain: unknown session ${id}`)
      mounted = id
    } },
  })
  await dock.open(oldId)
  assert.deepEqual(attempts, [oldId, oldId])
  assert.equal(dock.mounted(), oldId)
})

test('the session map: each object knows its DSH session, the overview lists them by session', async () => {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-session-')))
  const idea = await desk.addIdea({ text: '冷萃的苦味' })
  const draft = await desk.openDraft({ ideaId: idea.id })
  const study = await desk.openStudy({ title: '一条爆款', url: 'https://www.xiaohongshu.com/explore/abc?xsec_token=1' })
  await desk.setSession(draft.id, 'session-a')
  await desk.setSession(study.id, 'session-b')
  assert.equal(desk.sessionOwner('session-a'), draft.id)
  assert.equal(desk.sessionOwner('session-b'), study.id)
  assert.equal(desk.sessionOwner('session-x'), '')
  const o = await desk.overview()
  assert.deepEqual(o.sessions['session-a'], { id: draft.id, kind: 'draft', title: draft.title })
  assert.equal(o.sessions['session-b'].kind, 'study')
  assert.equal(Object.keys(o.sessions).length, 2)
  // Reloaded from disk (a DSH restart): the map is still there.
  const again = new DeskStore(desk.directory)
  await again.load()
  assert.equal(again.sessionOwner('session-a'), draft.id)
})

test('making content: the original link reaches the video workbench whole', () => {
  const xhs = 'https://www.xiaohongshu.com/explore/6650a1b2000000001e01abcd?xsec_token=ABx1-_yZ%3D&xsec_source=pc_search'
  // A topic card from the radar: the source that has a link is the original.
  const fromRadar = { source: { title: 't', sources: [{ title: 'no link', form: 'video' }, { title: '原作', url: xhs, platform: 'xiaohongshu', form: 'image' }] } }
  assert.equal(originOf(fromRadar).url, xhs)
  // A link the user wrote down.
  assert.equal(originOf({ title: '记下的', link: xhs }).url, xhs)
  assert.equal(originOf({ title: '记下的', link: xhs }).platform, 'xiaohongshu')
  assert.equal(originOf({ title: '原创' }), null)
  const brief = hypitBrief({ title: 'x', platform: '小红书', seconds: 30, origin: originOf(fromRadar) })
  assert.ok(brief.includes(xhs))
})

test('a spare conversation: handed out once, never one that already has words or an owner', async () => {
  const { SessionHub } = await import('../src/session-hub.js')
  const dir = await mkdtemp(join(tmpdir(), 'desk-spare-'))
  const made = []
  const said = new Set()
  const agent = (id) => ({ id, session: { id, header: {}, deriveMessages: () => (said.has(id) ? [{ role: 'user' }] : []) }, inbox: { nextTurn: [] }, ctx: {} })
  const ctx = {
    effect() {}, on() {}, agents: { list: () => [] },
    systemPrompt: { section: () => () => {} },
    workspaceRegistry: { get: () => ({}), resolveByPath: async () => ({ id: 'ws' }) },
    sessionTitle: { rename: async () => {} },
    sessionController: {
      create: async ({ sessionId }) => { const id = sessionId || `s${made.length + 1}`; made.push(id); return { sessionId: id } },
      resolveAgent: async (id) => ({ agent: agent(id) }),
    },
  }
  const owners = new Map()
  const hub = new SessionHub(ctx, { name: 't', folder: join(dir, 'c'), workspace: 'W', guide: () => '', tools: () => [], lookup: (sid) => owners.get(sid) || '', spareFile: join(dir, 'spare.json') })
  const spare = await hub.warm()
  assert.equal(spare, 's1')
  // The spare is handed to the first object…
  assert.equal(await hub.take('draft-a', 'A'), 's1')
  assert.equal(hub.ownerOf('s1'), 'draft-a')
  // …and never to a second one: the next object gets a new session.
  owners.set('s1', 'draft-a')
  assert.notEqual(await hub.take('draft-b', 'B'), 's1')
  // A spare someone already wrote into is not handed out either.
  const next = await hub.warm()
  said.add(next)
  const got = await hub.take('draft-c', 'C')
  assert.notEqual(got, next)
})

test('style thumbnails: a small cover is used as it is, a large one is shrunk once to a cached file', async () => {
  const { Thumbs } = await import('../src/thumbs.js')
  const { writeFile, stat } = await import('node:fs/promises')
  const { execFileSync } = await import('node:child_process')
  const dir = await mkdtemp(join(tmpdir(), 'desk-thumbs-'))
  const thumbs = new Thumbs(join(dir, 'cache'))
  const tiny = join(dir, 'tiny.png')
  await writeFile(tiny, Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000105fe02fe0d0a2db40000000049454e44ae426082', 'hex'))
  assert.equal(await thumbs.path(tiny), tiny, 'a small picture is shown from where it is')
  assert.equal(await thumbs.path(join(dir, 'missing.png')), '')
  assert.equal(await thumbs.path(''), '')
  if (process.platform === 'darwin') {
    const big = join(dir, 'big.png')
    execFileSync('ffmpeg', ['-loglevel','error','-f','lavfi','-i','color=s=2400x2400','-frames:v','1',big])
    const before = (await stat(big)).size
    const out = await thumbs.path(big)
    if (before > 400 * 1024) {
      assert.ok(out.startsWith(join(dir, 'cache')), 'a large picture gets a cached copy')
      assert.ok((await stat(out)).size < before)
    } else assert.equal(out, big)
    assert.equal(await thumbs.path(big), out, 'second time from memory')
  }
})

test('查看旧会话不写回整个工作台数据，也不能重新打开已移交的历史记录', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-read-history-'))
  t.after(() => rm(directory, {recursive:true,force:true}))
  const store = new DeskStore(directory)
  const draft = await store.openDraft({title:'查看旧稿'})
  await store.update(state => Object.assign(state.drafts[0], {
    sessionId:'current', pastSessions:[{sessionId:'old'},{sessionId:'moved',movedTo:'other'}],
    pageSessions:{inbox:{sessionId:'page'}},
  }))
  const file = join(directory, 'desk.json')
  const before = await stat(file, {bigint:true})
  for (const id of ['current','old','page']) assert.equal((await store.switchSession(draft.id,id,{keep:true})).id,draft.id)
  for (const id of ['moved','stranger']) await assert.rejects(store.switchSession(draft.id,id,{keep:true}), {code:'NOT_FOUND'})
  const after = await stat(file, {bigint:true})
  assert.deepEqual([after.ino,after.mtimeNs], [before.ino,before.mtimeNs])
})
