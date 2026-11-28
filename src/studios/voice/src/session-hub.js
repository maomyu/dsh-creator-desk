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
    this.summaries = new Map()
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

  /** Our tools on one of our sessions' agents, once. Other sessions are left alone. */
  async attach(agent) {
    // On a hot reload the DSH agent can outlive this plugin. Its ownership
    // still needs to be loaded before we decide whether to attach our tools.
    await this.ready
    const owner = this.ownerOf(agent?.session?.id || agent?.id)
    if (!owner || this.attached.has(agent) || !agent?.ctx?.tools?.register) return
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
      const r = await this.ctx.sessionController.resolveAgent(sessionId)
      return Boolean(r && !('error' in r) && r.agent?.session?.header?.origin !== 'subagent')
    } catch { return false }
  }

  /** Fold the actual conversation and retain only its summary, reading each journal prefix once. */
  async summary(sessionId) {
    const persistence = this.ctx.sessionPersistence ?? this.ctx.get?.('sessionPersistence')
    const previous = this.summaries.get(sessionId)
    if (previous?.pending) return previous.pending
    const pending = (async () => {
      let handle
      try {
        const known = await persistence?.stat?.(sessionId)
        if (persistence?.stat && !known) return null
        if (known && previous?.value?.revision === known.revision) return previous.value
        handle = await persistence?.open(sessionId, 'read', {})
        if (!handle) return null
        const start = handle.inheritedEventCount || 0
        const cached = previous?.value
        const state = cached && (known?.eventCount ?? cached.offset) >= cached.offset ? { ...cached }
          : { offset: start, title: '', turns: 0, activityAt: 0, humanTurn: false }
        const { events } = await handle.read(state.offset)
        for (const event of events) {
          const message = event.data?.message ?? event.data
          if (event.type === 'user/message') {
            if (message?.source?.kind !== 'user') continue
            const rpcId = String(message?.source?.rpcId || '')
            state.humanTurn = !rpcId.startsWith('dsh-wb:')
            if (state.humanTurn) {
              if (!state.turns) state.title = (message.content || []).filter(part => part.type === 'text')
                .map(part => part.text).join(' ').replace(/\s+/gu, ' ').trim().slice(0, 24) || '附件对话'
              state.turns++
            } else if (!(rpcId.startsWith('dsh-wb:v1:video:') &&
              message.content?.some(part => part.type === 'text' && part.text.split('\n').at(-1)?.startsWith('工作台回执 ')))) continue
          } else if (event.type !== 'job/settled' && (event.type !== 'assistant/message' || !state.humanTurn || !message?.content?.length)) continue
          state.activityAt = Math.max(state.activityAt, Number(event.time) || 0)
        }
        return { ...state, offset: state.offset + events.length, revision: known?.revision }
      } catch { return previous?.value || null }
      finally { try { await handle?.close?.() } catch {} }
    })()
    this.summaries.set(sessionId, { value: previous?.value, pending })
    const value = await pending
    this.summaries.set(sessionId, { value })
    return value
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
