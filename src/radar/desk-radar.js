/**
 * 爆款雷达并进自媒体工作台（11-23 定）：找样本、对标账号的数据层和工具在工作台里跑。
 *
 * - 资料还是 ~/.dsh/viral-radar 那一份（library.json），原样读写，不迁移；
 *   写锁是 SQLite 文件锁，独立的雷达插件还装着时两边同时写也安全。
 * - radar_collect / radar_library / radar_save 名字不变，技能不用改。
 * - 研究跟着工作台的对话走：选题箱（工作台首页）的一段对话第一次取数，自动建一个研究，
 *   这段对话从此属于它。以前在雷达里开的研究对话，按雷达自己的记录认回来。
 * - 「拆第 N 条」「出 N 个选题」不再绕「雷达 → 交接 → 工作台」：同一个进程，直接开拆解、建批次。
 */
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { RadarStore } from './store.js'
import { createTools } from './tools.js'
import { createHostApi } from './host-api.js'
import { pickRows, boardOrder } from './board.js'
import { RadarError } from './errors.js'

/** 用户刚在提问卡里同意把额度提到这个数（选项里写着这个数、没有「不」）。 */
export function confirmedRaise(events, budget) {
  const n = Number(budget)
  if (!Number.isInteger(n)) return false
  const calls = new Map()
  let last = null
  for (const event of events || []) {
    const data = event?.data
    if (event?.type === 'tool/call' && data?.name === 'ask_user_question') calls.set(data.callId, true)
    else if (event?.type === 'tool/result') {
      const id = data?.message?.toolCallId
      if (!calls.has(id)) continue
      const text = (data.message.content || []).filter((p) => p?.type === 'text').map((p) => p.text).join('')
      try { last = JSON.parse(text) } catch { last = null }
    } else if (event?.type === 'user/message' && data?.source?.kind === 'user') last = null
  }
  const picked = (last?.answers || []).flatMap((a) => [...(Array.isArray(a?.selected) ? a.selected : [a?.selected]), a?.custom].filter(Boolean)).map(String)
  return picked.some((label) => new RegExp(`(^|\\D)${n}(\\D|$)`).test(label) && !/不/.test(label))
}

export class DeskRadar {
  /**
   * @param directory   雷达资料目录（~/.dsh/viral-radar）
   * @param deskDir     工作台目录：研究和对话的对应关系记在这里
   * @param hub         () => mediaProviders
   * @param desk        工作台的 DeskStore（交接用）
   * @param ownerOf     (sessionId) => 这段对话属于工作台的哪个对象（'' 不是工作台的）
   * @param kindOf      (ownerId) => 'desk' | 'draft' | 'study'
   * @param rename      (sessionId, title) => 给对话改名
   */
  constructor({ directory, deskDir, hub = () => undefined, desk, ownerOf = () => '', kindOf = () => '', rename = async () => {} }) {
    this.store = new RadarStore(directory, { hub })
    this.directory = directory
    this.file = join(deskDir, 'research.json')
    this.desk = desk
    this.ownerOf = ownerOf
    this.kindOf = kindOf
    this.renameSession = rename
    this.api = createHostApi({ store: this.store })
    this.map = { sessions: {} }
    this.legacy = {}
    this.info = new Map() // studyId → { id, title, used, budget, named }
    this.queue = Promise.resolve()
    this.ready = this.load().catch(() => {})
  }

  async load() {
    try { this.map = { sessions: {}, ...JSON.parse(await readFile(this.file, 'utf8')) } } catch {}
    // 以前雷达自己的对话：sid → 研究。只读，用来认回旧对话。
    try {
      const old = JSON.parse(await readFile(join(this.directory, 'native-sessions.json'), 'utf8'))
      for (const [sid, v] of Object.entries(old.sessions || {})) if (v?.owner && v.owner !== 'home') this.legacy[sid] = v.owner
    } catch {}
    await this.refresh().catch(() => {})
  }

  async save() {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${randomUUID()}.tmp`
    await writeFile(tmp, JSON.stringify(this.map, null, 2) + '\n', { mode: 0o600 })
    await rename(tmp, this.file)
  }

  serial(fn) {
    const run = this.queue.then(fn)
    this.queue = run.catch(() => {})
    return run
  }

  /** 研究的名字和额度，给每轮的说明同步读。 */
  async refresh(studyId = '') {
    const ids = studyId ? [studyId] : [...new Set([...Object.values(this.map.sessions), ...Object.values(this.legacy)])]
    for (const id of ids) {
      try {
        const { study } = await this.store.studyView(id)
        this.info.set(id, { id: study.id, title: study.title, used: study.used, budget: study.budget, named: study.named !== false })
      } catch {}
    }
  }

  studyOf(sessionId) {
    if (!sessionId) return ''
    return this.map.sessions[sessionId] || this.legacy[sessionId] || ''
  }

  /** 这段对话第一次取数：选题箱的对话自动建一个研究；稿子、拆解和普通对话不建。 */
  async bind(sessionId, title) {
    await this.ready
    return this.serial(async () => {
      const had = this.studyOf(sessionId)
      if (had) return had
      const owner = this.ownerOf(sessionId)
      if (!owner || this.kindOf(owner) !== 'desk') return ''
      const study = await this.store.createStudy({ title: String(title || '新研究').slice(0, 20), budget: 20, named: false, origin: 'chat' })
      this.map.sessions[sessionId] = study.id
      await this.save()
      this.info.set(study.id, { id: study.id, title: study.title, used: study.used || 0, budget: study.budget, named: false })
      await this.renameSession(sessionId, '研究 · ' + study.title).catch(() => {})
      return study.id
    })
  }

  /** 这段对话的研究，写进每轮的说明（额度、第 N 条、交接怎么做）。 */
  guide(sessionId) {
    const id = this.studyOf(sessionId)
    const owner = this.ownerOf(sessionId)
    if (!id && this.kindOf(owner) !== 'desk') return ''
    const study = id ? this.info.get(id) : null
    const lines = ['# 找样本（爆款雷达，已并进选题箱）']
    if (!id) {
      lines.push('- 这段对话还没有研究。用户说一个赛道或贴一条链接要找样本，直接用 radar_collect 取数：第一次取数会自动建一个以关键词命名的研究（额度 20 次），这段对话从此属于它。先按买家会搜的话想 2–4 个关键词，每个关键词每个平台 1 次请求，额度内不用问。')
    } else if (!study) {
      lines.push(`- 这段对话属于研究 ID ${id}；额度先用 radar_library(op="status") 查。`)
    } else {
      const left = Math.max(0, study.budget - study.used)
      lines.push(
        `- 这段对话属于研究「${study.title}」（ID ${study.id}）。取数一律 radar_collect，studyId 可以省略。`,
        left > 0
          ? `- 额度：已用 ${study.used} / ${study.budget} 次，还剩 ${left} 次。额度内取数不问，回复里顺带说用了几次。`
          : `- 额度：已用 ${study.used} / ${study.budget} 次，已经用完。现有样本照常用，再取数先问。`,
        `- 只有这次要取的数会超过剩下的 ${left} 次时，用 ask_user_question 问一次：「提高到 N 次」和「先不取」。同意了再带 raiseBudget=N 取；同一件事只问一次。`,
        study.named ? '' : '- 这个研究还没有正式名字：先用 radar_library(op="rename") 起一个 2–12 字的名字。',
      )
    }
    lines.push(
      '- 「第 N 条」指选题箱里样本按热度排的第 N 条（radar_library op=status 的 board 按这个顺序）。',
      '- 拆第 N 条：radar_library(op="handoff", for="breakdown", ranks=[N]) 拿到拆解的 draftId，再 desk_study(op="read") 读资料、desk_study(op="save") 存四段。就在这段对话里做，不用让用户去别处点。',
      '- 出 N 个选题：radar_library(op="handoff", for="topics", ranks=[…]) 拿到 draftId，再调 N 次 desk_study(op="from_samples", draftId, samples=[依据的序号], title, headlines, hook, outline, reason)，选题卡进选题箱。',
    )
    return lines.filter(Boolean).join('\n')
  }

  /** radar_collect / radar_library 要的对话信息（见 tools.js 的 session 参数）。 */
  session() {
    const sid = (exec) => exec?.agent?.session?.id || ''
    return {
      study: (exec) => this.studyOf(sid(exec)),
      changed: () => this.refresh().catch(() => {}),
      bind: (exec, title) => this.bind(sid(exec), title),
      raise: (exec, budget) => {
        try { return confirmedRaise(exec.agent.session.snapshotEvents(), budget) } catch { return false }
      },
      board: async (studyId) => boardOrder((await this.store.studyView(studyId)).samples),
      handoff: (exec, input) => this.handoff(exec, input),
    }
  }

  /** 「拆第 N 条」「出 N 个选题」：证据板上的几条直接进工作台。 */
  async handoff(exec, input = {}) {
    const studyId = this.studyOf(exec?.agent?.session?.id || '') || String(input.studyId || '')
    if (!studyId) throw new RadarError('NO_STUDY', '这段对话还没有研究：先取一批样本。')
    const view = await this.store.studyView(studyId)
    const ranks = (Array.isArray(input.ranks) ? input.ranks : []).map(Number).filter((n) => Number.isInteger(n) && n > 0)
    const rows = pickRows(view.samples, { ranks })
    if (!rows.length) throw new RadarError('NO_ROWS', `样本里没有第 ${ranks.join('、') || '?'} 条（现在共 ${view.samples.length} 条）。`)
    const samples = await this.store.samplesForDesk(rows.slice(0, 10).map((r) => r.evidenceId))
    if (input.for === 'breakdown') {
      const st = await this.desk.openStudy(samples[0])
      return { draftId: st.id, title: st.title, rank: ranks[0], alreadyBroken: Boolean(st.breakdown),
        next: '用 desk_study(op="read", draftId) 读样本资料，拆四段后 desk_study(op="save", draftId, …) 保存。' }
    }
    if (input.for !== 'topics') throw new RadarError('BAD_HANDOFF', 'for 要写 breakdown 或 topics。')
    const batch = await this.desk.batchFor(samples, `研究「${view.study.title}」`)
    return { draftId: batch.id, count: batch.count,
      samples: samples.map((x, n) => ({ n: n + 1, title: x.title, likes: x.metrics?.likes ?? null, tags: x.tags })),
      next: '每个选题调用一次 desk_study(op="from_samples", draftId, samples=[依据的 n])。' }
  }

  /** 全局工具：每段对话都有（和原来雷达一样）。 */
  tools(defineTool, accessFor) {
    return createTools({ defineTool, store: this.store, accessFor, session: this.session() })
  }
}
