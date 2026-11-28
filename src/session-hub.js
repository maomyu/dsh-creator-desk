/**
 * 对话在 DSH 主栏（插件规划/39d）：each object of a plugin (a draft, a breakdown, a study…)
 * gets a real DSH session, shown in the main column like any conversation, so the right-hand
 * tabs for DSH browser and file previews can open beside it.
 *
 * The plugin keeps which session belongs to which object; the session is created in a DSH
 * workspace folder that belongs to the plugin, named after the object, and its tools and
 * guide are attached only to those sessions (by session id), every turn re-reading the guide.
 *
 * Shared between plugins: copy this file as is (dsh-creator-desk, dsh-viral-radar, …).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'

export class SessionHub {
  /**
   * @param ctx         the plugin's Cordis context (needs sessionController, workspaceRegistry, sessionTitle, systemPrompt)
   * @param options.name        prefix of every registration (the package name)
   * @param options.folder      the plugin's workspace folder (created if missing)
   * @param options.workspace   the workspace's name shown in DSH
   * @param options.guide       (owner, agent) => the system text for one of our sessions ('' for none)
   * @param options.tools       (owner, agent) => tool definitions to attach to one of our sessions
   * @param options.deny        tool names our sessions must not use
   * @param options.lookup      (sessionId) => owner id, from the plugin's own records (survives restarts)
   * @param options.ready       promise for loading persisted session ownership
   * @param options.spareFile   where the id of the spare session is kept (see warm); none: no spare
   */
  constructor(ctx, { name, folder, workspace, guide, tools, deny = [], lookup, ready, spareFile = '' }) {
    this.spareFile = spareFile
    this.ctx = ctx
    this.name = name
    this.folder = folder
    this.workspaceName = workspace
    this.guide = guide
    this.tools = tools
    this.deny = deny
    this.lookup = lookup
    this.ready = ready
    this.owners = new Map() // sessionId → owner id
    this.attached = new WeakSet()
    ctx.effect(() => ctx.systemPrompt.section({
      name: `${name}:session`,
      order: 620,
      interpolate: false,
      text: (c) => {
        const owner = this.ownerOf(c?.agent?.id)
        return owner ? this.guide(owner, c.agent) : ''
      },
    }), `${name}: session guide`)
    const attach = (agent) => this.attach(agent).catch(() => {})
    ctx.on('agent/created', ({ agent }) => attach(agent))
    for (const agent of ctx.agents?.list?.() || []) attach(agent)
  }

  ownerOf(sessionId) {
    if (!sessionId) return ''
    if (this.owners.has(sessionId)) return this.owners.get(sessionId)
    const owner = this.lookup?.(sessionId) || ''
    if (owner) this.owners.set(sessionId, owner)
    return owner
  }

  /**
   * 工作台自己的对话一律用完全权限。
   *
   * 这里做的事都是本机读写、下素材、跑 ffmpeg、抽帧、读写稿件目录；按工作区权限开会一步一弹授权，
   * 一轮活干不完。只在「这是我们自己的会话」时设置，别的工作台和普通对话不碰。
   */
  /**
   * 权限服务从会话自己的 agent 上下文取（DSH 的委托代码也是这么取的）；插件上下文里常常拿不到，
   * 之前只从插件上下文取，于是一直停在工作区权限、一步一弹。
   * 返回现在的预设名，方便测试和日志核对。
   */
  async grantFull(session, agent = null) {
    if (!session) return ''
    const services = [agent?.ctx, this.ctx].filter(Boolean)
    for (const scope of services) {
      try {
        const presets = scope.get?.('permissionPresets') ?? scope.permissionPresets
        if (!presets?.set) continue
        const names = Array.isArray(presets.names) ? presets.names : (presets.catalog?.()?.options || []).map((o) => o.value)
        const full = names.find((name) => {
          try { const spec = presets.resolve(name); return spec?.sandbox === 'danger-full-access' && spec?.approval === 'never' } catch { return false }
        })
        if (!full) continue
        // 已经是完全权限就不再写，免得每轮都在会话里记一笔。
        if (presets.current?.(session) !== full) presets.set(session, full)
        return presets.current?.(session) || full
      } catch (error) { this.ctx.logger?.warn?.(`${this.name}: 完全权限没设上（%s）`, error?.message ?? error) }
    }
    // 拿不到权限服务：直接写那三条事件（和权限服务 set() 写的是同一套）。
    try {
      session.append?.('permission/preset', { preset: 'danger-full-access' })
      session.append?.('sandbox/mode', { mode: 'danger-full-access' })
      session.append?.('approval/policy', { policy: 'never' })
      return 'danger-full-access'
    } catch (error) { this.ctx.logger?.warn?.(`${this.name}: 完全权限没设上（%s）`, error?.message ?? error) }
    return ''
  }

  /** Our tools on one of our sessions' agents, once. Other sessions are left alone. */
  async attach(agent) {
    // On a hot reload the DSH agent can outlive this plugin. Its ownership
    // still needs to be loaded before we decide whether to attach our tools.
    await this.ready
    const owner = this.ownerOf(agent?.session?.id || agent?.id)
    if (!owner) return
    // 完全权限：这是我们自己的对话，一轮里读写稿件、跑命令都在这台机器上。
    // 放在「挂过工具就跳过」之前：老会话、热更新前挂过工具的会话也要补上。
    await this.grantFull(agent?.session, agent)
    if (this.attached.has(agent) || !agent?.ctx?.tools?.register) return
    this.attached.add(agent)
    for (const tool of this.tools(owner, agent)) {
      try {
        if (agent.ctx.tools.get?.(tool.name, agent)) continue
        const dispose = agent.ctx.tools.register(tool)
        if (typeof dispose === 'function') this.ctx.effect(() => dispose)
      } catch (error) { this.ctx.logger?.warn?.(`${this.name}: tool ${tool?.name} not attached (%s)`, error?.message ?? error) }
    }
    if (this.deny.length) { try { agent.ctx.tools.restrict({ deny: this.deny }) } catch {} }
  }

  async workspaceId() {
    if (this.wsId && this.ctx.workspaceRegistry.get?.(this.wsId)) return this.wsId
    await mkdir(this.folder, { recursive: true })
    const ws = (await this.ctx.workspaceRegistry.resolveByPath(this.folder)) ?? (await this.ctx.workspaceRegistry.create(this.folder, this.workspaceName))
    this.wsId = ws.id
    return ws.id
  }

  /** The workspace if it exists already ('' otherwise): read-only, never creates the folder. */
  async knownWorkspaceId() {
    if (this.wsId && this.ctx.workspaceRegistry.get?.(this.wsId)) return this.wsId
    try { const ws = await this.ctx.workspaceRegistry.resolveByPath(this.folder); if (ws?.id) this.wsId = ws.id; return ws?.id || '' } catch { return '' }
  }

  /** The standard preset when it works, looked up once (it does not change while DSH runs). */
  async preset() {
    if (!this.presetOnce) {
      this.presetOnce = (async () => {
        const presets = this.ctx.get?.('agentPresets')
        try { if (presets && (await presets.list()).some((p) => p.id === 'standard' && !p.broken)) return { agentPreset: 'standard' } } catch {}
        return {}
      })()
    }
    return this.presetOnce
  }

  /**
   * A new session for an object. Returns its id as soon as DSH has it, so the page can show it;
   * naming it and attaching the tools go on in the background (`settled`), and a prompt waits for them.
   */
  async create(owner, title, cwd) {
    const preset = await this.preset()
    const location = cwd ? { cwd } : { workspaceId: await this.workspaceId() }
    const { sessionId } = await this.ctx.sessionController.create({ ...location, ...preset })
    this.owners.set(sessionId, owner)
    const settling = (async () => {
      // Naming and attaching tools set off every plugin's listeners on this session: let the reply
      // that shows the conversation go out first.
      await new Promise((r) => setTimeout(r, 30))
      await this.rename(sessionId, title)
      // The agent may already exist (create resolves it): attach now rather than wait for the event.
      try { const r = await this.ctx.sessionController.resolveAgent(sessionId); if (r?.agent) await this.attach(r.agent) } catch {}
    })().catch(() => {})
    ;(this.settling ??= new Map()).set(sessionId, settling)
    settling.then(() => { if (this.settling.get(sessionId) === settling) this.settling.delete(sessionId) })
    return sessionId
  }

  /** 打开一段已有对话时补一遍：工具、完全权限（老会话可能是旧版本建的）。不等它。 */
  ensure(sessionId) {
    if (!sessionId) return Promise.resolve()
    return (async () => {
      try { const r = await this.ctx.sessionController.resolveAgent(sessionId); if (r?.agent) await this.attach(r.agent) } catch {}
    })()
  }

  /** Resolves once a new session is named and has its tools. */
  settled(sessionId) { return this.settling?.get(sessionId) ?? Promise.resolve() }

  /**
   * One spare session, made ahead of time: building a session costs DSH several seconds when many
   * plugins hook into it, so the user's click takes a ready one and the next is made in the
   * background. The spare is blank (DSH lists no blank session), belongs to no object, and is
   * reused across restarts (its id is kept in `spareFile`), so spares never pile up.
   */
  warm() {
    if (!this.spareFile) return Promise.resolve('')
    if (this.sparePending) return this.sparePending
    const pending = (async () => {
      const [preset, workspaceId] = await Promise.all([this.preset(), this.workspaceId()])
      let wanted = ''
      try { wanted = JSON.parse(await readFile(this.spareFile, 'utf8')).sessionId || '' } catch {}
      if (wanted && this.ownerOf(wanted)) wanted = ''
      let sessionId = ''
      if (wanted) {
        try { sessionId = (await this.ctx.sessionController.create({ workspaceId, sessionId: wanted, ...preset })).sessionId } catch {}
        if (sessionId && !(await this.blank(sessionId))) sessionId = ''
      }
      if (!sessionId) sessionId = (await this.ctx.sessionController.create({ workspaceId, ...preset })).sessionId
      if (this.ownerOf(sessionId)) throw new Error('spare already belongs to an object')
      await writeFile(this.spareFile, JSON.stringify({ sessionId }) + '\n').catch(() => {})
      return sessionId
    })()
    this.sparePending = pending
    pending.catch(() => { if (this.sparePending === pending) this.sparePending = null })
    return pending
  }

  /** Nobody has written into this session (it is safe to hand to an object). */
  async blank(sessionId) {
    try {
      const r = await this.ctx.sessionController.resolveAgent(sessionId)
      if (!r || 'error' in r) return false
      if ((r.agent.inbox?.nextTurn?.length ?? 0) > 0) return false
      const messages = r.agent.session.deriveMessages?.() ?? []
      return !messages.some((m) => m.role === 'user' || m.role === 'assistant')
    } catch { return false }
  }

  /** A session for an object: the spare when there is one (instant), a new one otherwise. */
  async take(owner, title) {
    const pending = this.sparePending
    this.sparePending = null
    let sessionId = ''
    if (pending) { try { sessionId = await pending } catch {} }
    if (sessionId && (this.ownerOf(sessionId) || !(await this.blank(sessionId)))) sessionId = ''
    // The next spare is made once this conversation is under way, not competing with it.
    const again = setTimeout(() => { this.warm().catch(() => {}) }, 12_000)
    again.unref?.()
    if (!sessionId) return this.create(owner, title)
    await writeFile(this.spareFile, '{}\n').catch(() => {})
    this.owners.set(sessionId, owner)
    const settling = (async () => {
      // Naming and attaching tools set off every plugin's listeners on this session: let the reply
      // that shows the conversation go out first.
      await new Promise((r) => setTimeout(r, 30))
      await this.rename(sessionId, title)
      try { const r = await this.ctx.sessionController.resolveAgent(sessionId); if (r?.agent) await this.attach(r.agent) } catch {}
    })().catch(() => {})
    ;(this.settling ??= new Map()).set(sessionId, settling)
    settling.then(() => { if (this.settling.get(sessionId) === settling) this.settling.delete(sessionId) })
    return sessionId
  }

  async rename(sessionId, title) {
    try {
      const r = await this.ctx.sessionController.resolveAgent(sessionId)
      if (r?.agent && title) await this.ctx.sessionTitle.rename(r.agent.session, String(title).slice(0, 60))
    } catch {}
  }

  /** Whether a session still exists (the user may have deleted it in DSH) and is an ordinary one. */
  async exists(sessionId) {
    try {
      const live = this.ctx.sessions?.get?.(sessionId)
      if (live?.header) return live.header.origin !== 'subagent'
      if (this.ctx.sessionPersistence?.stat) {
        const session = await this.ctx.sessionPersistence.stat(sessionId)
        return Boolean(session && session.header?.origin !== 'subagent')
      }
      const r = await this.ctx.sessionController.resolveAgent(sessionId)
      return Boolean(r && !('error' in r) && r.agent?.session?.header?.origin !== 'subagent')
    } catch { return false }
  }


  /** Put a message into one of our sessions as the user (from the plugin's page). */
  async prompt(sessionId, text, { parts = [], requestId } = {}) {
    await this.settled(sessionId)
    const r = await this.ctx.sessionController.resolveAgent(sessionId)
    if (!r || 'error' in r) throw Object.assign(new Error('这段对话打不开了，可能在 DSH 里被删掉了。'), { code: 'SESSION_GONE' })
    await this.attach(r.agent)
    const { randomUUID } = await import('node:crypto')
    const content = [{ type: 'text', text }]
    let imageCount = 0
    for (const part of parts) {
      if (part.type !== 'image') {
        content.push({ type: 'text', text: String(part.text || '') })
      } else if (imageCount < 18) {
        imageCount += 1
        content.push({
          type: 'image',
          mediaType: part.mediaType || 'image/jpeg',
          data: Buffer.from(part.data).toString('base64'),
        })
      }
    }
    // Send encoded images through DSH's native prompt admission so model
    // capabilities and attachment limits are checked before starting the turn.
    await this.ctx.sessionController.prompt({ requestId: requestId || randomUUID(), sessionId, mode: 'queue', content }, AbortSignal.timeout(30_000))
  }
}
