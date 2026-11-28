/**
 * 对话归属（0.12）：一段会话只属于一个对象。
 *
 * 0.12 起页面条只翻画布、不换会话：一份工作台就是一段项目对话，稿子、拆解各用自己的对话。
 * 这里守两条：当前对话压过「已转到」的痕迹；旧版本留下的页会话仍算这一台的旧对话。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'

const desk = async () => new DeskStore(await mkdtemp(join(tmpdir(), 'desk-owner-')))

test('首页开稿：这段对话交给新稿；「已转到」的痕迹盖不回来（重新建索引也一样）', async () => {
  const d = await desk()
  const home = await d.assistant()
  await d.setSession(home.id, 's-home')
  const draft = await d.openDraft({ title: '冷萃咖啡' })
  assert.equal((await d.claimDraftSession(draft.id, 's-home')).previousId, home.id)
  // 重新建索引，等价于刷新后再读一次。
  await d.indexSessions(await d.load())
  assert.equal(await d.sessionOwner('s-home'), draft.id, '归属是那篇新稿，不是助理')
  const o = await d.overview()
  assert.equal(o.sessions['s-home'].id, draft.id, '总览里也是新稿')
  assert.equal(o.sessions['s-home'].past, undefined, '不是「以前的对话」')
  const from = await d.draft(home.id)
  assert.ok(from.pastSessions.some((p) => p.sessionId === 's-home' && p.movedTo === draft.id), '旧主那里留一条「已转到」，点得回去')
  await d.newSession(draft.id, 's-replacement')
  const after = await d.overview()
  assert.equal(after.sessions['s-home'].id, draft.id, '换到新对话后，先前那个仍归接收项目')
  assert.equal(d.sessionOwner('s-home'), draft.id)
  await assert.rejects(d.switchSession(home.id, 's-home'), { code: 'NOT_FOUND' })
})

test('同时接收同一段首页对话时最多只给一个项目', async () => {
  const d = await desk()
  const home = await d.assistant()
  await d.setSession(home.id, 's-home')
  const a = await d.openDraft({ title: '制作图文' })
  const b = await d.openDraft({ title: '另做视频' })
  const claims = await Promise.all([d.claimDraftSession(a.id, 's-home'), d.claimDraftSession(b.id, 's-home')])
  assert.equal(claims.filter(Boolean).length, 1)
  assert.equal((await d.overview()).sessions['s-home'].id, claims.find(Boolean).draft.id)
})

test('总览里：当前对话压过以前的记录；旧数据里页的会话算这一台的旧对话', async () => {
  const d = await desk()
  const home = await d.assistant()
  await d.setSession(home.id, 's-home')
  await d.update((s) => {
    const x = s.drafts.find((y) => y.id === home.id)
    // 模拟旧版本留下的数据：各列表页自己的会话 + 一条「转到别处」的痕迹。
    x.pageSessions = { inbox: { sessionId: 's-inbox', at: Date.now() } }
    x.pastSessions = [{ sessionId: 's-home', at: Date.now(), movedTo: 'whatever' }]
    return x
  })
  const o = await d.overview()
  assert.equal(o.sessions['s-home'].id, home.id)
  assert.equal(o.sessions['s-home'].past, undefined, '当前的那条说了算')
  assert.equal(o.sessions['s-inbox'].past, true, '旧页会话是「以前的对话」')
  assert.equal(o.sessions['s-inbox'].page, 'inbox', '还记着是哪一页的')
})

test('一篇稿以前的对话仍算它的：切回去时工具和说明照常挂上', async () => {
  const d = await desk()
  const draft = await d.openDraft({ title: '冷萃咖啡' })
  await d.setSession(draft.id, 's-new')
  await d.update((s) => {
    const x = s.drafts.find((y) => y.id === draft.id)
    x.pastSessions = [{ sessionId: 's-old', at: Date.now() }]
    return x
  })
  assert.equal(await d.sessionOwner('s-old'), draft.id)
})

test('opening another desk conversation reuses the persisted assistant without rewriting the draft store', async () => {
  const d = await desk()
  const [first, racing] = await Promise.all([d.assistant(), d.assistant()])
  assert.equal(first.id, racing.id)
  const { stat } = await import('node:fs/promises')
  const file = join(d.directory, 'desk.json')
  const before = await stat(file, { bigint: true })
  assert.equal((await d.assistant()).id, first.id)
  assert.equal((await stat(file, { bigint: true })).ino, before.ino)
  await d.newSession(first.id, 'fresh')
  assert.equal((await d.assistant()).sessionId, 'fresh')
})
