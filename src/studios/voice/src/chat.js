/**
 * 声音工作台面板里的对话。每个配音工程一段，「desk」一段用于新建工程。
 *
 * Same shape as 自媒体工作台 (插件开发指南 2.3): the host keeps each
 * conversation as a normal session; this module remembers which session
 * belongs to which project (chats.json, separate from the paid-task index),
 * resumes it when the panel opens, and turns its events into what the panel
 * draws. Only the person at this machine can type into this panel, so turns
 * here are the owner's and may use the voice tool.
 */
import { randomUUID } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWrite, failure } from './store.js'
import { createQuestionTool, normalizeAnswers, sendTurn, summarizeEvents, titleFrom } from './panel.js'

/** 对话里一次最多发多少字。与面板（src/client/logic.js 的 CHAT_MAX）保持一致。 */
export const CHAT_MAX = 8000

function confine(session) {
  try {
    session.append('permission/preset', { preset: 'workspace-write' })
    session.append('sandbox/mode', { mode: 'workspace-write' })
    session.append('approval/policy', { policy: 'never' })
  } catch {}
}

export function voiceGuide(project, desk) {
  const base = [
    '# 声音工作台面板',
    '你在「声音工作台」里帮用户把文字变成配音。用中文，简短，不超过 8 行。不要提工具名或技能名。',
    '- 旁白、分轨与私有音色分别用 voice_narrate、voice_separate、voice_clone；查音色用 voice_narrate(op="voices")。',
    '- 生成前先报价。这个面板尚未迁到原生会话，只能用面板自己的 ask_user 确认；普通会话才用 ask_user_question。同意后带 confirmed=true。requestId 同一意图重试沿用，新意图另建编号。',
    '- 逐段编辑、重做、恢复旧任务和导出分段 ZIP 使用当前工程里的操作。通过配旁白生成的整条音频，用 voice_narrate(op="state") 查进度和文件。',
    '- 不读取或修改插件源码、宿主配置和存储文件。结果不确定时先核对原任务。',
    '- 给自媒体稿件配旁白时带稿件 ID 或标题，结果会放回原稿；使用私有音色前先核对授权和上传同意。',
  ]
  if (desk) return [...base, '- 用户贴来文字并要求配音时，用 voice_narrate 报价，确认后生成。'].join('\n')
  return [...base, `- 当前工程：「${project.title}」（projectId: ${project.id}），${project.segments.length} 段，音色 ${project.settings.voiceId}，语速 ${project.settings.speed}。`].join('\n')
}

export class VoiceChats {
  constructor({ ctx, engine, directory, tools = [], defineTool }) {
    this.tools = tools
    this.ctx = ctx
    this.engine = engine
    this.file = join(directory, 'chats.json')
    this.directory = directory
    this.defineTool = defineTool
    this.live = new Map()
    this.agents = new WeakSet()
    this.links = null
  }

  /** Panel agents are the owner by construction. */
  isPanel(agent) { return Boolean(agent && this.agents.has(agent)) }

  async readLinks() {
    if (this.links) return this.links
    try { this.links = JSON.parse(await readFile(this.file, 'utf8')) } catch { this.links = {} }
    if (!this.links || typeof this.links !== 'object' || Array.isArray(this.links)) this.links = {}
    return this.links
  }

  async link(key, sessionId, meta) {
    const links = await this.readLinks()
    const list = (links[key] || []).filter((c) => c.sessionId !== sessionId)
    links[key] = [{ sessionId, ...meta, updatedAt: Date.now() }, ...list].slice(0, 20)
    await mkdir(this.directory, { recursive: true })
    await atomicWrite(this.file, JSON.stringify(links))
  }

  async project(key) {
    if (key === 'desk') return null
    const p = (await this.engine.snapshot()).projects.find((x) => x.id === key)
    if (!p) throw failure('找不到工程', 'NOT_FOUND', 404)
    return p
  }

  async chatFor(key) {
    const live = this.live.get(key)
    if (live) return live
    await this.project(key)
    const selection = this.ctx.get?.('agentDefaultModel')?.currentSelection?.() ?? {}
    if (!selection.provider || !selection.model) throw failure('还没有可用的模型。打开「设置 → 模型」选一个默认模型再对话。', 'NO_MODEL', 400)
    const links = await this.readLinks()
    const resumeId = links[key]?.[0]?.sessionId || ''
    const chat = { key, sessionId: resumeId, running: false, question: null }
    const presets = this.ctx.get?.('agentPresets')
    let presetId
    try { presetId = presets ? (await presets.resolve()).id : undefined } catch {}
    const setup = async (agentCtx) => {
      if (presetId) await presets.mount(agentCtx, presetId)
      for (const t of this.tools) { try { agentCtx.tools.register(t) } catch {} }
      try { agentCtx.tools.restrict({ deny: ['ask_user_question'] }) } catch {}
      try { agentCtx.tools.register(createQuestionTool(this.defineTool, chat)) } catch {}
      agentCtx.systemPrompt?.context?.({ name: 'voice-workbench:panel', order: 205, interpolate: false, text: () => voiceGuide(chat.projectCache, chat.key === 'desk') })
    }
    chat.projectCache = await this.project(key)
    const agents = this.ctx.get?.('agents')
    const agentOptions = { provider: selection.provider, model: selection.model }
    let handle
    if (resumeId) { try { handle = await agents.resume({ resumeSessionId: resumeId, agentOptions, setup }) } catch {} }
    // Name the session ourselves: without it the host hands out session-1, which collides across plugins.
    if (!handle) handle = await agents.create({ sessionId: `session-${randomUUID()}`, meta: { cwd: this.directory, origin: 'subagent' }, agentOptions, setup })
    chat.handle = handle
    chat.agent = handle.agent
    chat.sessionId = handle.agent?.session?.id ?? chat.sessionId
    this.agents.add(handle.agent)
    confine(handle.agent?.session)
    this.live.set(key, chat)
    if (!resumeId || chat.sessionId !== resumeId) await this.link(key, chat.sessionId, { title: '新对话', turns: 0 })
    return chat
  }

  async send(key, message) {
    message = String(message ?? '').trim()
    if (!message) throw failure('先说一句要做什么', 'EMPTY', 400)
    const count = [...message].length
    // Never cut a script silently: the assistant would voice a version the user did not write.
    if (count > CHAT_MAX) throw failure(`这段有 ${count} 字，对话一次最多 ${CHAT_MAX} 字，超了 ${count - CHAT_MAX} 字，没有发送。长稿请用左侧「新建配音」粘贴（单个工程最多 50000 字），或分几次发。`, 'TOO_LONG', 413)
    const chat = await this.chatFor(key)
    if (chat.running) throw failure('上一句还在跑，等它回完再发，或者先停止。', 'CHAT_BUSY', 409)
    chat.projectCache = await this.project(key)
    const links = await this.readLinks()
    const known = links[key]?.find((c) => c.sessionId === chat.sessionId)
    await this.link(key, chat.sessionId, { title: !known || known.title === '新对话' ? titleFrom(message) : known.title, turns: (known?.turns ?? 0) + 1 })
    chat.running = true
    try { await sendTurn(chat, message, this.ctx.get?.('sessions')) } catch (e) { chat.running = false; throw e }
    chat.agent.whenIdle().catch(() => {}).finally(() => { chat.running = false; chat.question = null })
    return { running: true }
  }

  async events(sessionId) {
    const live = this.ctx.get?.('sessions')?.get?.(sessionId)
    if (live?.snapshotEvents) return live.snapshotEvents()
    const persistence = this.ctx.get?.('sessionPersistence')
    if (!persistence) return []
    let handle
    try {
      handle = await persistence.open(sessionId, 'read', {})
      return (await handle.read(0, Number.MAX_SAFE_INTEGER, {}))?.events ?? []
    } catch { return [] } finally { try { await handle?.close?.() } catch {} }
  }

  async poll(key) {
    const chat = this.live.get(key)
    if (!chat) {
      const sessionId = (await this.readLinks())[key]?.[0]?.sessionId || ''
      return { key, ...summarizeEvents(sessionId ? await this.events(sessionId) : []), running: false, question: null }
    }
    // key on the reply and on the card lets the panel drop a late reply that belongs to another project.
    return { key, ...summarizeEvents(chat.agent.session.snapshotEvents()), running: chat.running, question: chat.question ? { id: chat.question.id, key: chat.key, questions: chat.question.questions } : null }
  }

  /**
   * Answer the card that is open right now in this project. The panel sends the
   * card id it showed; a card from another project, or one already replaced,
   * is refused even when its question ids and labels look the same.
   */
  async answer(key, answers, questionId) {
    const chat = this.live.get(key)
    if (!chat?.question) throw failure('这个问题已经结束了', 'NO_QUESTION', 400)
    if (typeof questionId !== 'string' || !questionId || questionId !== chat.question.id || chat.key !== key)
      throw failure('这张确认卡不是这个工程当前要回答的（可能是刚切换工程留下的）。没有提交，请看当前工程的确认卡再选。', 'QUESTION_MISMATCH', 409)
    chat.question.resolve(normalizeAnswers(chat.question.questions, answers))
    return {}
  }

  async stop(key) {
    const chat = this.live.get(key)
    if (!chat?.running) return {}
    try { chat.question?.reject(new Error('已停止。')) } catch {}
    chat.agent.cancel({ kind: 'user' })
    return {}
  }

  /**
   * The workbench conversation created a project: that conversation continues
   * as the project's own, so opening the project keeps what was said.
   */
  async adopt(projectId) {
    const desk = this.live.get('desk')
    const links = await this.readLinks()
    if (!projectId || this.live.has(projectId) || links[projectId]?.length) return false
    const deskLink = links.desk?.[0]
    if (!deskLink) return false
    links[projectId] = [deskLink]
    links.desk = (links.desk || []).slice(1)
    await atomicWrite(this.file, JSON.stringify(links))
    if (desk) {
      this.live.delete('desk')
      desk.key = projectId
      desk.projectCache = await this.project(projectId).catch(() => desk.projectCache)
      this.live.set(projectId, desk)
    }
    return true
  }

  async close() {
    for (const chat of this.live.values()) {
      try { chat.question?.reject(new Error('对话已关闭。')) } catch {}
      try { chat.agent?.cancel?.({ kind: 'disposed' }) } catch {}
      try { await chat.handle?.dispose?.() } catch {}
    }
    this.live.clear()
  }
}
