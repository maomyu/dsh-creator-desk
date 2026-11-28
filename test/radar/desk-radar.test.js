/**
 * 爆款雷达并进工作台（11-23）：
 * - 选题箱（工作台首页）的对话第一次取数自动建研究，这段对话从此属于它；稿子的对话不建。
 * - 「拆第 N 条」「出选题」不再绕雷达交接：直接开拆解、建批次。
 * - 以前雷达里的研究对话按雷达自己的记录认回来。
 * - 雷达的接口在工作台里也有一份：独立雷达停用后，换小红书链接、读原图照常。
 * - 技能随插件包注册，排在 ~/.agents/skills 的旧副本前面。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../../src/desk.js'
import { DeskRadar, confirmedRaise } from '../../src/radar/desk-radar.js'
import { hostApi, setLocalHost } from '../../src/hosts.js'
import { createSkillProvider, readOwnSkills, SKILL_RANK } from '../../src/skills.js'

const aweme = (id, likes) => ({
  aweme_id: String(id), desc: `作品 ${id}`, create_time: 1794000000,
  author: { sec_uid: 'u' + id, nickname: '作者' + id, follower_count: 50000 },
  statistics: { digg_count: likes, comment_count: 1, collect_count: 1, share_count: 0, play_count: likes * 20 },
})
const page = (rows) => ({ code: 200, data: { business_data: rows.map((aweme_info) => ({ data: { aweme_info } })), business_config: { has_more: 0 } } })
const ROWS = [aweme(1000000001, 100), aweme(1000000002, 120), aweme(1000000003, 90), aweme(1000000004, 110), aweme(1000000005, 900)]

async function setup({ legacy = null } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'desk-radar-'))
  const radarDir = join(root, 'viral-radar')
  await mkdir(radarDir, { recursive: true })
  if (legacy) await writeFile(join(radarDir, 'native-sessions.json'), JSON.stringify(legacy))
  const desk = new DeskStore(join(root, 'creator-desk'))
  const home = await desk.assistant()
  await desk.setSession(home.id, 'session-home')
  const idea = await desk.addIdea({ text: '一篇稿' })
  const draft = await desk.openDraft({ ideaId: idea.id })
  await desk.setSession(draft.id, 'session-draft')
  const hub = { status: async () => ({ services: { tikhub: true } }), dataRequest: async () => ({ status: 200, requestId: 'r1', payload: page(ROWS) }) }
  const renamed = []
  const state = await desk.load()
  const kinds = Object.fromEntries(state.drafts.map((d) => [d.id, d.kind || 'draft']))
  const radar = new DeskRadar({
    directory: radarDir, deskDir: join(root, 'creator-desk'), hub: () => hub, desk,
    ownerOf: (sid) => desk.sessionOwner(sid) || '', kindOf: (id) => kinds[id] || '',
    rename: async (sid, title) => { renamed.push([sid, title]) },
  })
  await radar.ready
  const tools = radar.tools((t) => t, async () => {})
  const run = async (name, args, sid) => JSON.parse(await tools.find((t) => t.name === name).execute(args, { agent: { session: { id: sid, snapshotEvents: () => [] } } }))
  return { desk, radar, run, renamed, home, draft, radarDir }
}

test('选题箱对话第一次取数：自动建研究，对话改名，说明里带额度', async () => {
  const { radar, run, renamed } = await setup()
  const r = await run('radar_collect', { platform: 'douyin', keyword: '军队文职' }, 'session-home')
  assert.ok(r.study?.id, '记到了一个研究')
  assert.equal(radar.studyOf('session-home'), r.study.id)
  assert.deepEqual(renamed[0], ['session-home', '研究 · 军队文职'])
  assert.match(radar.guide('session-home'), /研究「军队文职」/)
  assert.match(radar.guide('session-home'), /已用 1 \/ 20 次/)
})

test('稿子的对话取数：不建研究（样本照样取）', async () => {
  const { radar, run } = await setup()
  const r = await run('radar_collect', { platform: 'douyin', keyword: '冷萃' }, 'session-draft')
  assert.ok(r.items?.length)
  assert.equal(radar.studyOf('session-draft'), '')
})

test('资料库允许把同一个作品证据编号同时传给两个参数', async () => {
  const { run } = await setup()
  const batch = await run('radar_collect', { platform: 'douyin', keyword: '冷萃' }, 'session-draft')
  const evidenceId = batch.items[0].evidenceId
  assert.ok(evidenceId)
  const expected = await run('radar_library', { op: 'read', evidenceId }, 'session-draft')
  const read = await run('radar_library', { op: 'read', id: evidenceId, evidenceId }, 'session-draft')
  assert.equal(read.evidenceId, evidenceId)
  assert.deepEqual(read, expected)
  assert.equal(read.error, undefined)
})

test('拆第 N 条：直接在工作台开拆解；出选题：直接建批次', async () => {
  const { desk, run } = await setup()
  await run('radar_collect', { platform: 'douyin', keyword: '军队文职' }, 'session-home')
  const b = await run('radar_library', { op: 'handoff', for: 'breakdown', ranks: [1] }, 'session-home')
  const st = await desk.draft(b.draftId)
  assert.equal(st.kind, 'study')
  assert.match(st.title, /1000000005/, '第 1 条是最热那条')
  const t = await run('radar_library', { op: 'handoff', for: 'topics', ranks: [1, 2] }, 'session-home')
  assert.equal(t.count, 2)
})

test('以前雷达里的研究对话：按雷达自己的记录认回来', async () => {
  const { radar } = await setup({ legacy: { sessions: { 'session-old': { owner: 'study-x' }, 'session-h': { owner: 'home' } } } })
  assert.equal(radar.studyOf('session-old'), 'study-x')
  assert.equal(radar.studyOf('session-h'), '')
})

test('雷达的接口在工作台里也有一份：全局上没有时用它', () => {
  const api = { version: 3, source: async () => null }
  const had = globalThis.__dshViralRadarHost
  delete globalThis.__dshViralRadarHost
  try {
    setLocalHost('radar', api)
    assert.equal(hostApi('radar'), api)
  } finally {
    setLocalHost('radar', null)
    if (had) globalThis.__dshViralRadarHost = had
  }
})

test('额度只有用户在提问卡里同意了这个数才提高', () => {
  const ev = [
    { type: 'tool/call', data: { name: 'ask_user_question', callId: 'c1' } },
    { type: 'tool/result', data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: JSON.stringify({ answers: [{ selected: ['提高到 40 次'] }] }) }] } } },
  ]
  assert.equal(confirmedRaise(ev, 40), true)
  assert.equal(confirmedRaise(ev, 60), false)
})

test('技能随插件包：每个都注册得出来，加载时附上「在工作台里用」', async () => {
  const skills = readOwnSkills()
  assert.ok(skills.length >= 30, `own-skills 里有 ${skills.length} 个`)
  for (const name of ['dshdesk-draft', 'dshdesk-douyin-radar', 'dshdesk-viral-breakdown', 'dshdesk-benchmark-accounts']) {
    assert.ok(skills.some((s) => s.name === name), name)
  }
  const provider = createSkillProvider()
  const list = await provider.list()
  assert.ok(list.every((c) => c.rank === SKILL_RANK && c.rank < 500), '排在 ~/.agents/skills（500）前面')
  const one = list.find((c) => c.name === 'dshdesk-douyin-radar')
  const loaded = await provider.get({ name: one.name, locator: one.locator })
  assert.match(loaded.content, /在自媒体工作台里使用/)
  assert.match(loaded.content, /不要用 bash 改 desk\.json/)
})
