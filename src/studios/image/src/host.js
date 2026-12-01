import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { SERVICE } from './typert.js'
import {
  createEmptyState,
  ensureActiveSession,
  loadState,
  migrateState,
  newSession,
  readAssetData,
  panelReferences,
  assetPreviewUrl,
  readAssetOriginal,
  saveState,
} from './store.js'
import {
  HUB_MISSING,
  PROVIDER_DEFS,
  PROVIDER_ORDER,
  getDefinition,
  publicProviderSettings,
} from './providers.js'
import { Engine, MAX_TEXT, editLabel, isEditRequest, shortLabel } from './engine.js'
import { StyleLibrary, deleteStyle, publicStyle, readStyleImage, saveStyle, setStyleCategory } from './styles-lib.js'
import { StyleStudio } from './studio.js'
import { createModelCaller } from './model.js'
import { PromptWriter } from './prompt-writer.js'
import { TOOL_NAMES, createTools, routingNote } from './tools.js'
import { installBundledSkills } from './skills-install.js'
import { DATA_DIR, detailPair } from './store.js'
import { ownerGate } from './owner.js'
import { basename } from 'node:path'
import { generationSourceSessionId, sessionProjectOrigin } from './project-origin.js'
import { ensureProject, projectGenerations, projectOf } from './project-state.js'
import { compareRecentConversations, sessionActivityAt } from './recency.js'

const VERSION = '0.10.12'
/** Reference pictures another plugin may hand over with one request. */
const PLUGIN_MAX_REFS = 4

let markRequest

function publicError(error) {
  const code = typeof error?.code === 'string' ? error.code : 'unavailable'
  const message = typeof error?.message === 'string' && error.message.trim()
    ? error.message.trim().slice(0, 500)
    : '生图工作台暂时无法完成这项操作，请稍后重试。'
  return { error: { code, message } }
}

class ImageWorkbench extends TypertRemoteService {
  constructor(ctx, config) {
    super(ctx, SERVICE)
    markRequest.call(this)
    this.setup(ctx, config)
  }

  /** Everything except the Cordis/Typert registration, so tests can drive it directly. */
  setup(ctx, config) {
    this.ctx = ctx
    this.config = config || {}
    this.state = createEmptyState()
    this.assetCache = new Map()
    this.styleCoverCache = new Map()
    this.styles = new StyleLibrary({ logger: ctx.logger })
    this.engine = new Engine({
      state: () => this.state,
      sessionById: id => this.sessionById(id),
      activeSession: () => this.activeSession(),
      providerStatus: () => this.providerStatus(),
      hub: () => this.hub(),
      styles: this.styles,
      logger: ctx.logger,
    })
    const callModel = createModelCaller({
      llm: () => { try { return ctx.get?.('llm') } catch { return undefined } },
      defaultModel: () => { try { return ctx.get?.('agentDefaultModel') } catch { return undefined } },
      attachments: () => { try { return ctx.get?.('attachments') } catch { return undefined } },
    })
    this.writer = new PromptWriter({ callModel })
    this.studio = new StyleStudio({
      callModel,
      state: () => this.state,
      save: () => saveState(this.state),
      styles: this.styles,
      logger: ctx.logger,
    })
    this.statusCache = { at: 0, value: {} }
    this.toolsMounted = false
    this.ready = this.init()
    // A hot update can arrive while bundled styles are being installed. Let the
    // next instance see the finished migration before it reads the same store.
    ctx.effect?.(() => () => this.ready)
    this.installAgentSurface()
    this.joinHub()
    this.exposeForPlugins()
  }

  /**
   * Other host plugins (自媒体工作台) make pictures through the workbench, so
   * every picture lands in one place the user already knows, with the same
   * provider choice, styles and history. One creation per caller project.
   *
   *   const iw = globalThis.__dshImageWorkbenchHost   // version 2
   *   const { styles } = await iw.styles()
   *   const { images, product, style, references } = await iw.generate({
   *     prompt, ratio, style: styles[0].name, referenceImages: [dataUrl],
   *     project: '自媒体 · 标题', projectId: 'draft-123', caller: '自媒体工作台', signal,
   *   })
   */
  exposeForPlugins() {
    const api = {
      version: 2,
      generate: input => this.generateFor(input),
      status: () => this.providerStatus(),
      styles: () => this.stylesFor(),
    }
    globalThis.__dshImageWorkbenchHost = api
    this.ctx.effect?.(() => () => { if (globalThis.__dshImageWorkbenchHost === api) delete globalThis.__dshImageWorkbenchHost })
  }

  /** The style library as the user sees it in the workbench, for another plugin's picker. */
  async stylesFor() {
    await this.ready
    const { styles } = await this.styles.scan('')
    const out = []
    for (const style of styles) {
      out.push({
        name: style.name,
        title: style.title,
        category: style.category,
        summary: style.summary,
        tags: [...style.tags],
        ratio: style.ratio,
        refCount: style.refs.length,
        cover: await this.styleCover(style) || '',
      })
    }
    return { styles: out }
  }

  /**
   * @param {object} input
   * @param {string} input.prompt
   * @param {string} [input.ratio]
   * @param {string} [input.style] - a style name from `styles()`
   * @param {string[]} [input.referenceImages] - up to 4 `data:image/…` URLs, sent
   *        to the model as they are; anything else in the list is dropped
   * @param {string} [input.project] - creation display name
   * @param {string} [input.projectId] - stable project identity within the caller
   * @param {string} [input.projectKey] - optional distinct deliverable within the same source
   * @param {string} [input.sourceTitle] - optional source draft name, separate from the deliverable title
   * @param {string} [input.sourceSessionId] - the exact DSH conversation that requested this round
   * @param {string} [input.caller]
   * @param {string} [input.ref]
   * @param {AbortSignal} [input.signal]
   * @param {(event: object) => void|Promise<void>} [input.onProgress] - observer of the recorded request and generation outcome
   */
  async generateFor(input = {}) {
    await this.ready
    const caller = String(input.caller || '其他插件')
    const project = String(input.project || caller).slice(0, 100)
    const projectId = typeof input.projectId === 'string' ? input.projectId : ''
    const projectKey = typeof input.projectKey === 'string' ? input.projectKey.trim().slice(0, 160) : ''
    const sourceTitle = typeof input.sourceTitle === 'string' ? input.sourceTitle.trim().slice(0, 80) : ''
    const origin = caller === '自媒体工作台' && projectId
      ? { kind: 'creator', id: projectId, title: sourceTitle || project }
      : { kind: 'unknown' }
    let session = this.state.sessions.find(({ external }) => projectId || projectKey
      ? external?.projectId === projectId && external.caller === caller && (external.projectKey || '') === projectKey
      : external === project)
    if (!session) {
      session = newSession(project)
      session.external = projectId || projectKey ? { caller, projectId, ...(projectKey ? { projectKey } : {}) } : project
      session.projectOrigin = origin
      this.state.sessions.unshift(session)
    } else if (origin.kind === 'creator') {
      session.title = project
      session.projectOrigin = origin
      const work = projectOf(this.state, session)
      if (work) {
        work.title = project
        work.origin = origin
      }
    }
    const references = (Array.isArray(input.referenceImages) ? input.referenceImages : [])
      .filter(value => typeof value === 'string' && value.startsWith('data:image/'))
      .slice(0, PLUGIN_MAX_REFS)
    const prompt = String(input.prompt || '')
    const referenceLabels = references.map((_, index) => `参考图 ${index + 1}`)
    const from = caller.slice(0, 60)
    const report = async (stage, generation, detail) => {
      if (typeof input.onProgress !== 'function') return
      try {
        await input.onProgress({
          stage, at: Date.now(), handoff: { from, to: '生图工作台', text: prompt, attachments: [...referenceLabels] },
          ...(generation ? { sessionId: session.id, generationId: generation.id } : {}),
          ...(detail ? { detail } : {}),
        })
      } catch (error) {
        this.ctx.logger?.warn?.('image-workbench: progress listener failed (%s)', error?.code || 'observer-error')
      }
    }
    let generation
    try {
      const started = await this.engine.start({
        sessionId: session.id, text: prompt, prompt,
        ratio: typeof input.ratio === 'string' ? input.ratio : '',
        count: 1,
        styleName: typeof input.style === 'string' && input.style ? input.style : undefined,
        referenceImages: references,
        referenceLabels,
        origin: { kind: 'chat', label: from, ref: String(input.ref || '').slice(0, 120), sourceSessionId: input.sourceSessionId },
      })
      generation = started.generation
    } catch (error) {
      await report('rejected', null, publicError(error).error.message)
      throw error
    }
    await report('accepted', generation)
    await this.engine.wait(generation.id, input.signal)
    if (generation.status !== 'ok') {
      const uncertain = generation.status === 'uncertain'
      const detail = generation.error || '这一张没有生成成功。'
      await report(uncertain ? 'uncertain' : 'failed', generation, detail)
      throw Object.assign(new Error(detail), { code: uncertain ? 'UNCERTAIN' : 'GENERATE_FAILED', uncertain })
    }
    await report('succeeded', generation)
    const images = []
    for (const asset of generation.assets) {
      const url = await readAssetOriginal(asset)
      const comma = url.indexOf(',')
      images.push({ buffer: Buffer.from(url.slice(comma + 1), 'base64'), mime: url.slice(5, url.indexOf(';')), assetId: asset.id })
    }
    return {
      images,
      product: generation.model,
      provider: generation.provider,
      sessionId: session.id,
      generationId: generation.id,
      style: generation.style?.name || '',
      // The caller's pictures go first, ahead of the style's own, so they are the ones counted here.
      references: Math.min(references.length, generation.referenceCount || 0),
    }
  }

  /**
   * Keys and endpoints live in the 接口与密钥 plugin (service \`mediaProviders\`).
   * Say we use it, so its settings page lists us, and refresh the routing note
   * whenever a key changes there.
   */
  joinHub() {
    const root = this.ctx
    if (!root?.inject) return
    root.inject(['mediaProviders'], scope => {
      scope.effect(() => scope.mediaProviders.registerConsumer({ id: 'image-workbench', label: '生图工作台', kinds: ['image'] }))
      scope.effect(() => scope.mediaProviders.onChange(() => { void this.providerStatus().catch(() => {}) }))
      void this.providerStatus().catch(() => {})
    })
  }

  hub() {
    try {
      return this.ctx.get?.('mediaProviders')
    } catch {
      return undefined
    }
  }

  /**
   * Conversation surface: the five image tools on every agent, plus a short
   * routing note so image requests default to this workbench. Tools live on
   * the agent that runs a conversation, so register for existing agents and
   * for each one created later.
   */
  installAgentSurface() {
    const root = this.ctx
    if (!root?.inject) return
    root.inject(['workspaceRegistry'], scope => {
      const registry = scope.workspaceRegistry
      this.workspaceRegistry = registry
      scope.effect(() => () => { if (this.workspaceRegistry === registry) this.workspaceRegistry = undefined })
    })
    const tools = createTools({
      canAccess: ownerGate(root),
      accessFor: exec => {
        const scope = exec.agent.ctx
        return { fs: scope.get?.('fs') ?? scope.fs, policy: scope.get?.('sandboxPolicy') ?? root.get?.('sandboxPolicy') }
      },
      engine: this.engine,
      styles: this.styles,
      projectFor: (exec, context) => this.projectForChat(exec, context),
      providerStatus: () => this.providerStatus(),
      attachments: () => {
        try { return root.get?.('attachments') } catch { return undefined }
      },
      defineTool,
      logger: root.logger,
    })
    const done = new WeakSet()
    const register = agent => {
      const tools_ = agent?.ctx?.tools
      if (!tools_?.register || done.has(agent)) return
      done.add(agent)
      try {
        for (const tool of tools) {
          if (tools_.accessAllowed?.(tool.name, agent) === false || tools_.get?.(tool.name, agent)) continue
          const dispose = tools_.register(tool)
          if (typeof dispose === 'function') root.effect(() => dispose)
        }
        this.toolsMounted = true
      } catch (error) {
        root.logger?.warn?.('image-workbench: agent tool registration failed (%s)', error?.message ?? error)
      }
    }
    root.inject(['tools', 'agents'], scope => {
      for (const agent of scope.agents.list()) register(agent)
      scope.on('agent/created', ({ agent }) => register(agent))
    })
    root.inject(['systemPrompt'], scope => {
      try {
        scope.systemPrompt.context({
          name: 'image-workbench:routing',
          order: 230,
          interpolate: false,
          text: () => routingNote(this.statusCache.value, this.statusCache.hub),
        })
      } catch (error) {
        root.logger?.warn?.('image-workbench: system prompt note failed (%s)', error?.message ?? error)
      }
    })
  }

  async projectForChat(exec, { sessionId, cwd }) {
    try {
      const desk = globalThis.__dshMediaDeskHost
      const id = desk?.bound?.(exec)
      if (id) {
        const draft = await desk.draft(id)
        if (draft?.id && !['desk', 'study'].includes(draft.kind)) {
          return { kind: 'creator', id: draft.id, title: draft.title }
        }
        return undefined
      }
      const registry = this.workspaceRegistry ?? this.ctx.get?.('workspaceRegistry')
      const workspace = cwd && sessionId && await registry?.resolveByPath?.(cwd)
      if (workspace?.id && workspace.sessionIds?.includes(sessionId)) {
        return { kind: 'dsh', id: workspace.id, title: workspace.name || basename(workspace.path || cwd) }
      }
    } catch {
      // A missing origin cannot prevent generation in the original chat.
    }
    return undefined
  }

  async init() {
    const loaded = await loadState()
    const migrated = migrateState(loaded || createEmptyState())
    this.state = migrated.state
    const changed = migrated.changed
    let interrupted = false
    for (const session of this.state.sessions) {
      for (const generation of session.generations || []) {
        if (generation.status === 'running') {
          generation.status = 'uncertain'
          delete generation.recovering
          generation.error = '应用重启，尚未确认原任务结果。请先到服务方核对，避免重复生成与收费。'
          generation.assistantText = generation.error
          generation.completedAt = Date.now()
          generation.elapsedMs = Math.max(0, generation.completedAt - (generation.createdAt || generation.completedAt))
          interrupted = true
        }
      }
    }
    await saveState(this.state)
    if (this.config.installSkills !== false) {
      try {
        this.skillReport = await installBundledSkills(DATA_DIR, { logger: this.ctx.logger })
      } catch (error) {
        this.ctx.logger?.warn?.('image-workbench: bundled skill install failed (%s)', error?.message ?? error)
      }
    }
    void this.providerStatus().catch(() => {})
    if (changed) this.ctx.logger?.info?.('image-workbench: migrated state to v2')
    if (interrupted) this.ctx.logger?.warn?.('image-workbench: preserved interrupted generations as uncertain')
  }

  async ensureReady() {
    await this.ready
  }

  sessionById(id) {
    return this.state.sessions.find(session => session.id === id)
  }

  activeSession() {
    return ensureActiveSession(this.state)
  }

  async providerStatus() {
    const hub = this.hub()
    let out = Object.fromEntries(PROVIDER_ORDER.map(provider => [provider, false]))
    if (hub) {
      try {
        const status = await hub.status()
        out = Object.fromEntries(PROVIDER_ORDER.map(provider => [provider, Boolean(status?.image?.[provider])]))
      } catch {}
    }
    this.statusCache = { at: Date.now(), value: out, hub: Boolean(hub) }
    return out
  }

  async appView() {
    const status = await this.providerStatus()
    const hub = this.hub()
    const publicSettings = publicProviderSettings(hub)
    const providers = {}
    for (const provider of PROVIDER_ORDER) {
      providers[provider] = {
        ...publicSettings[provider],
        configured: Boolean(status[provider]),
      }
    }
    const configuredCount = PROVIDER_ORDER.filter(provider => status[provider]).length
    return {
      version: VERSION,
      configuredCount,
      providers,
      hub: Boolean(hub),
      sessions: this.sessionsSummary(),
      projects: (this.state.projects || []).map(({ id, title, origin }) => ({ id, title, origin })),
      activeSessionId: this.state.activeSessionId,
      limits: { maxText: MAX_TEXT, maxImages: 4, previewMax: 1400, maxRefs: 10 },
      upscale: await this.engine.upscaleInfo(),
      agent: { tools: TOOL_NAMES, mounted: this.toolsMounted },
    }
  }

  sessionsSummary() {
    return [...this.state.sessions]
      .sort(compareRecentConversations)
      .map(session => {
        const project = projectOf(this.state, session)
        const sourceSessionId = session.chatRef || project?.sourceSessionId
          || generationSourceSessionId(session.generations?.findLast(generationSourceSessionId))
        return {
          id: session.id,
          title: session.title,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          activityAt: sessionActivityAt(session),
          ...(session.archivedAt ? { archivedAt: session.archivedAt } : {}),
          rounds: Array.isArray(session.generations) ? session.generations.length : 0,
          images: (session.generations || []).reduce((sum, generation) => sum + (generation.assets?.length || 0), 0),
          hasRunning: session.generations?.at(-1)?.status === 'running',
          hasReference: Boolean(session.selectedAssetId || session.source?.url),
          lastPrompt: [...(session.generations || [])].reverse().find(generation => generation.userText)?.userText || '',
          origin: session.origin === 'chat' ? 'chat' : 'panel',
          projectOrigin: project?.origin || sessionProjectOrigin(session),
          ...(project ? { projectId: project.id, projectTitle: project.title } : {}),
          ...(sourceSessionId ? { sourceSessionId } : {}),
        }
      })
  }

  async sessionsWithCovers(previewFiles = false) {
    const summaries = this.sessionsSummary()
    for (const summary of summaries) {
      const session = this.sessionById(summary.id)
      const generations = [...(session?.generations || [])].reverse()
      const generation = generations.find(item => item.status === 'ok' && item.assets?.length)
      const asset = generation?.assets?.find(item => item.id === session.selectedAssetId) || generation?.assets?.[0]
      if (!asset) continue
      try {
        summary.cover = await this.assetUrl(asset, previewFiles)
      } catch {
        // a missing preview should not hide the session from history
      }
    }
    return summaries
  }

  async assetUrl(asset, previewFiles = false) {
    if (previewFiles) return assetPreviewUrl(asset)
    const key = [asset.id, asset.preview || '', asset.file || ''].join('|')
    if (this.assetCache.has(key)) {
      const value = this.assetCache.get(key)
      this.assetCache.delete(key)
      this.assetCache.set(key, value)
      return value
    }
    const value = await readAssetData(asset)
    this.assetCache.set(key, value)
    while (this.assetCache.size > 64) this.assetCache.delete(this.assetCache.keys().next().value)
    return value
  }

  async serializeGenerations(items, { external = false, previewFiles = false } = {}) {
    const generations = []
    for (const generation of items) {
      const assets = []
      for (let index = 0; index < (generation.assets || []).length; index += 1) {
        const asset = generation.assets[index]
        assets.push({
          ...asset,
          label: asset.label || (generation.edit ? editLabel(generation.parentLabel, index) : shortLabel(index)),
          url: await this.assetUrl(asset, previewFiles),
        })
      }
      generations.push({
        ...generation,
        ...(external && generation.origin?.kind === 'chat' && generation.userText && { handoff: {
          from: generation.origin.label || '其他插件', to: '生图工作台', text: generation.userText,
          attachments: Array.isArray(generation.referenceLabels) ? generation.referenceLabels.filter(label => /^参考图 \d+$/u.test(label)) : [],
        } }),
        assets,
        imageCount: assets.length,
        providerLabel: getDefinition(generation.provider)?.label || (generation.provider === 'fal' ? 'fal.ai' : generation.provider),
        providerProduct: generation.upscale
          ? generation.model || generation.upscale.label
          : getDefinition(generation.provider)?.product || generation.model,
      })
    }
    return generations
  }

  async serializeSession(session, previewFiles = false) {
    const project = projectOf(this.state, session)
    const own = session.generations || []
    const others = project ? projectGenerations(this.state, session).filter(generation => !own.includes(generation)) : []
    const [generations, shared, references] = await Promise.all([
      this.serializeGenerations(own, { external: Boolean(session.external), previewFiles }),
      this.serializeGenerations(others, { previewFiles }),
      Promise.all((project?.references || []).map(async asset => ({ id: asset.id, label: asset.label, url: await this.assetUrl(asset, previewFiles) }))),
    ])
    return {
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      activityAt: sessionActivityAt(session),
      ...(session.archivedAt ? { archivedAt: session.archivedAt } : {}),
      ...(session.external ? { receivesHandoffs: true } : {}),
      welcome: session.welcome || '',
      origin: session.origin === 'chat' ? 'chat' : 'panel',
      selectedGenerationId: session.selectedGenerationId || '',
      selectedAssetId: session.selectedAssetId || '',
      source: project?.referencePost || session.source || null,
      ...(project ? { projectId: project.id, projectTitle: project.title, projectGenerations: shared, projectReferences: references } : {}),
      generations,
      rounds: generations.length,
      images: generations.reduce((sum, generation) => sum + generation.assets.length, 0),
      hasReference: Boolean(session.selectedAssetId || session.source?.url),
      hasRunning: generations.some(generation => generation.status === 'running'),
    }
  }

  async request(input, signal = AbortSignal.timeout(120_000)) {
    const principal = this.ctx?.invocation?.peer?.principal
    if (principal?.kind !== 'owner') {
      return { error: { code: 'forbidden', message: '仅当前应用所有者可以使用生图工作台。' } }
    }
    try {
      await this.ensureReady()
      signal?.throwIfAborted?.()
      return await this.dispatch(input, signal)
    } catch (error) {
      if (signal?.aborted) return { error: { code: 'aborted', message: '这次操作已取消。' } }
      this.ctx.logger?.warn?.('image-workbench: %s', error?.message ?? error)
      return publicError(error)
    }
  }

  async dispatch(input, signal) {
    signal?.throwIfAborted?.()
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.op !== 'string') {
      return { error: { code: 'invalid-request', message: '这项操作无法识别。' } }
    }
    switch (input.op) {
      case 'bootstrap': {
        const active = this.activeSession()
        return { app: await this.appView(), session: await this.serializeSession(active, input.previewFiles) }
      }
      case 'open': {
        const next = this.sessionById(input.sessionId)
        if (!next) return { error: { code: 'not-found', message: '这个创作已经不存在了。' } }
        if (next.archivedAt) return { error: { code: 'archived', message: '请先恢复这段对话。' } }
        this.state.activeSessionId = next.id
        await saveState(this.state)
        return { app: await this.appView(), session: await this.serializeSession(next, input.previewFiles) }
      }
      case 'app':
        return { app: await this.appView() }
      case 'poll': {
        const activity = input.includeActivity ? this.state.sessions.map(session => ({
          id: session.id,
          activityAt: sessionActivityAt(session),
          hasRunning: session.generations?.at(-1)?.status === 'running',
        })) : undefined
        if (input.activityOnly) return { activity }
        const session = input.sessionId ? this.sessionById(input.sessionId) : this.activeSession()
        if (!session) return { error: { code: 'not-found', message: '这个创作已经不存在了。' } }
        if (input.knownActivityAt === sessionActivityAt(session) && input.knownGenerationId === (session.generations.at(-1)?.id || '')) return { activity }
        return { session: await this.serializeSession(session, input.previewFiles), ...(activity ? { activity } : {}) }
      }
      case 'new-session': {
        const project = input.projectId ? (this.state.projects || []).find(row => row.id === input.projectId) : null
        if (input.projectId && !project) return { error: { code: 'not-found', message: '这个项目已经不存在了。' } }
        const next = newSession()
        if (project) {
          next.projectId = project.id
          next.projectOrigin = project.origin
        }
        this.state.sessions.unshift(next)
        this.state.activeSessionId = next.id
        await saveState(this.state)
        return { app: await this.appView(), session: await this.serializeSession(next, input.previewFiles) }
      }
      case 'create-project': {
        const from = this.sessionById(input.sessionId)
        if (!from || from.archivedAt) return { error: { code: 'not-found', message: '请先打开一段对话。' } }
        const title = typeof input.title === 'string' ? input.title.trim().slice(0, 80) : ''
        if (!title) return { error: { code: 'invalid-project', message: '请给项目取个名字。' } }
        const next = projectOf(this.state, from) ? newSession(title) : from
        if (next !== from) this.state.sessions.unshift(next)
        ensureProject(this.state, next, title)
        this.state.activeSessionId = next.id
        await saveState(this.state)
        return { app: await this.appView(), session: await this.serializeSession(next, input.previewFiles) }
      }
      case 'send':
        return await this.send(input)
      case 'select':
        return await this.select(input)
      case 'register-source': {
        const target = this.sessionById(input.sessionId)
        if (!target) return { error: { code: 'not-found', message: '这个创作已经不存在了。' } }
        const url = typeof input.url === 'string' ? input.url.trim() : ''
        const parsed = URL.parse(url)
        if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) {
          return { error: { code: 'invalid-link', message: '请粘贴完整的原帖链接。' } }
        }
        const note = typeof input.note === 'string' ? input.note.trim() : ''
        if (note.length > MAX_TEXT) {
          return { error: { code: 'too-long', message: '原帖备注请控制在 4000 字以内。' } }
        }
        const project = projectOf(this.state, target)
        const owner = project || target
        const field = project ? 'referencePost' : 'source'
        const previous = owner[field]
        const previousSource = target.source
        const previousActivity = target.activityAt
        const source = { url, note }
        owner[field] = source
        target.source = source
        if (previousSource?.url !== url || previousSource?.note !== note) target.activityAt = Date.now()
        try {
          await saveState(this.state)
        } catch (error) {
          if (owner[field] === source) owner[field] = previous
          if (target.source === source) {
            target.source = previousSource
            target.activityAt = previousActivity
          }
          throw error
        }
        return { source, activityAt: sessionActivityAt(target), hasReference: true }
      }
      case 'save-settings':
      case 'clear-key':
        return { error: { code: 'moved', message: this.hub() ? '模型与密钥已移到「设置 → 接口与密钥」。' : HUB_MISSING } }
      case 'upscale': {
        const { session: target } = await this.engine.upscale({
          sessionId: input.sessionId,
          assetId: input.assetId,
          mode: input.mode,
          factor: input.factor,
          origin: { kind: 'panel' },
        })
        return { app: await this.appView(), session: await this.serializeSession(target, input.previewFiles) }
      }
      case 'detail': {
        // The same spot before and after an enlargement, both at full resolution.
        const found = this.engine.locate(input.assetId, input.sessionId)
        const parent = found?.generation?.upscale ? this.engine.locate(found.generation.parentAssetId, input.sessionId) : null
        if (!found || !parent) return { error: { code: 'not-found', message: '这张图没有可对比的原图。' } }
        const pair = await detailPair(parent.asset, found.asset, { x: input.x, y: input.y })
        return pair ? { detail: pair } : { error: { code: 'unavailable', message: '这台电脑上暂时切不出细节对比。' } }
      }
      case 'export':
        return await this.exportAsset(input)
      case 'delete-session':
        return await this.deleteSession(input)
      case 'archive-session':
        return await this.archiveSession(input)
      case 'history':
        return { sessions: await this.sessionsWithCovers(input.previewFiles) }
      case 'styles':
        return await this.listStyles(input)
      case 'style-detail':
        return await this.styleDetail(input)
      case 'save-style':
        return await this.saveStyleFromPanel(input)
      case 'draft-prompt':
        return await this.draftPrompt(input, signal)
      case 'style-category':
        return await this.styleCategory(input)
      case 'studio-list':
        return { threads: this.studio.threads.map(thread => this.studio.publicThread(thread)) }
      case 'studio-open':
        return await this.studioOpen(input)
      case 'studio-get':
        return await this.studioView(this.studio.thread(input.threadId))
      case 'studio-say':
        return await this.studioSay(input, signal)
      case 'studio-patch':
        return await this.studioView(await this.studio.patch(input.threadId, input.fields || {}))
      case 'studio-undo':
        return await this.studioView(await this.studio.undo(input.threadId))
      case 'studio-save':
        return await this.studioSave(input)
      case 'studio-discard':
        await this.studio.discard(input.threadId)
        return { threads: this.studio.threads.map(thread => this.studio.publicThread(thread)) }
      case 'delete-style':
        return await this.deleteStyleFromPanel(input)
      default:
        return { error: { code: 'invalid-request', message: '这项操作无法识别。' } }
    }
  }

  async send(input) {
    const detached = input.detach === true
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId : ''
    // A creation that is gone is never swapped for whichever one is active.
    if (sessionId && !this.sessionById(sessionId)) {
      return { error: { code: 'not-found', message: '这个创作已经不存在了，没有出图。' } }
    }
    // A confirmation card only generates for the creation it was written in.
    if (input.reviewSessionId != null && (!sessionId || input.reviewSessionId !== sessionId)) {
      return { error: { code: 'session-mismatch', message: '这张确认卡属于另一个创作，没有出图。回到那个创作再确认，或在当前创作重新写提示词。' } }
    }
    const { session } = await this.engine.start({
      text: input.text,
      sessionId: sessionId || undefined,
      provider: input.provider,
      count: input.count,
      referenceImages: await panelReferences(this.state, input.referenceImages, sessionId ? this.sessionById(sessionId) : this.activeSession()),
      referenceLabels: input.referenceLabels,
      styleName: typeof input.style === 'string' ? input.style : '',
      draftStyle: input.draftStyle && typeof input.draftStyle === 'object' ? input.draftStyle : null,
      ratio: typeof input.ratio === 'string' ? input.ratio : '',
      prompt: typeof input.prompt === 'string' ? input.prompt : '',
      editOf: null,
      autoEdit: !detached,
      origin: { kind: 'panel' },
      persistReferences: true,
    })
    return { app: await this.appView(), session: await this.serializeSession(session, input.previewFiles) }
  }

  /**
   * Expand what the user typed into a detailed prompt for them to review.
   * Mirrors send()'s context (style, edit target, references) so the draft
   * matches what will actually be generated.
   */
  async draftPrompt(input, signal) {
    const text = typeof input.text === 'string' ? input.text.trim() : ''
    if (!text) return { error: { code: 'empty-prompt', message: '先写一句你想做的画面。' } }
    const session = input.sessionId ? this.sessionById(input.sessionId) : this.activeSession()
    if (!session) return { error: { code: 'not-found', message: '这个创作已经不存在了。' } }
    let style = null
    if (input.draftStyle && typeof input.draftStyle === 'object' && input.draftStyle.prompt) style = input.draftStyle
    else if (typeof input.style === 'string' && input.style) style = await this.styles.get(input.style)
    let edit = null
    if (input.detach !== true && !(input.referenceCount > 0) && isEditRequest(text)) {
      const target = this.engine.findAsset(session, input.selectedGenerationId || session.selectedGenerationId, input.selectedAssetId || session.selectedAssetId)
      if (target) edit = { label: target.asset.label }
    }
    const result = await this.writer.write({
      text,
      style: style ? { title: style.title, prompt: style.prompt, negative: style.negative } : null,
      edit,
      referenceCount: Number(input.referenceCount) || 0,
      previous: typeof input.previous === 'string' ? input.previous : '',
      feedback: typeof input.feedback === 'string' ? input.feedback : '',
      signal,
    })
    return { ...result, edit: Boolean(edit), styleTitle: style?.title || '' }
  }

  async styleCover(style, previewFiles = false) {
    const rel = style.cover || style.refs[0]
    if (!rel) return ''
    const key = `${style.dir}|${rel}|${style.mtime || 0}|${previewFiles}`
    if (this.styleCoverCache.has(key)) {
      const value = this.styleCoverCache.get(key)
      this.styleCoverCache.delete(key)
      this.styleCoverCache.set(key, value)
      return value
    }
    const value = await readStyleImage(style, rel, previewFiles)
    this.styleCoverCache.set(key, value)
    while (this.styleCoverCache.size > 128) this.styleCoverCache.delete(this.styleCoverCache.keys().next().value)
    return value
  }

  async listStyles(input) {
    if (input?.refresh) this.styles.invalidate()
    const { styles, problems } = await this.styles.scan('')
    const out = []
    for (const style of styles) out.push(publicStyle(style, await this.styleCover(style, input?.previewFiles)))
    return {
      styles: out,
      problems: problems.map(item => ({ name: item.name, problems: item.problems, path: item.dir })),
      tags: await this.styles.tags(''),
      categories: await this.styles.categories(''),
    }
  }

  async styleCategory(input) {
    const style = await this.styles.get(input?.name)
    if (!style) return { error: { code: 'not-found', message: '这个风格已经不存在了。' } }
    await setStyleCategory(style, input.category)
    this.styles.invalidate()
    return await this.listStyles(input)
  }

  async studioView(thread) {
    if (!thread) return { error: { code: 'not-found', message: '这份草稿已经不存在了。' } }
    const sources = []
    for (const id of thread.sourceAssetIds || []) {
      const found = this.engine.locate(id)
      if (found) sources.push({ id, label: found.asset.label, url: await this.assetUrl(found.asset) })
    }
    return {
      thread: { ...this.studio.publicThread(thread), sources },
      categories: await this.styles.categories(''),
    }
  }

  async studioOpen(input) {
    const assetIds = Array.isArray(input.assetIds) ? input.assetIds.filter(id => this.engine.locate(id)) : []
    if (input.mode === 'extract' && !assetIds.length) {
      return { error: { code: 'not-found', message: '要提炼的图已经不存在了。' } }
    }
    const thread = await this.studio.open({ mode: input.mode, styleName: input.styleName, assetIds })
    // Extraction starts by itself: the images are the first message.
    if (thread.mode === 'extract') {
      const images = []
      for (const id of thread.sourceAssetIds) images.push(await readAssetOriginal(this.engine.locate(id).asset))
      await this.studio.begin(thread.id, String(input.message || '').trim(), { images })
    }
    return await this.studioView(thread)
  }

  async studioSay(input, signal) {
    const thread = this.studio.thread(input.threadId)
    if (!thread) return { error: { code: 'not-found', message: '这份草稿已经不存在了。' } }
    const images = []
    if (input.withSources) {
      for (const id of thread.sourceAssetIds || []) {
        const found = this.engine.locate(id)
        if (found) images.push(await readAssetOriginal(found.asset))
      }
    }
    // Validation errors surface here; the model answers in the background and
    // the panel polls studio-get while it works.
    await this.studio.begin(thread.id, input.message, { images })
    return await this.studioView(thread)
  }

  async studioSave(input) {
    const thread = this.studio.thread(input.threadId)
    if (!thread) return { error: { code: 'not-found', message: '这份草稿已经不存在了。' } }
    const draft = thread.draft
    if (!draft.title || !draft.prompt) return { error: { code: 'invalid-style', message: '草稿还缺风格名或风格提示词；再聊一句补上。' } }
    const refImages = []
    const useSources = input.useSources !== false
    if (useSources) {
      for (const id of thread.sourceAssetIds || []) {
        const found = this.engine.locate(id)
        if (found) refImages.push(await readAssetOriginal(found.asset))
      }
    }
    const result = await saveStyle({
      ...draft,
      name: thread.baseStyle?.name || undefined,
      refImages,
      coverImage: refImages[0] || '',
    }, { overwrite: Boolean(thread.baseStyle) })
    this.styles.invalidate()
    thread.savedAs = { name: result.name, version: result.version }
    thread.baseStyle = { name: result.name, title: draft.title, version: result.version }
    thread.mode = 'edit'
    thread.messages.push({ role: 'system', text: `已保存为 ${result.name}（v${result.version}）`, at: Date.now() })
    await saveState(this.state)
    return { saved: result, ...(await this.studioView(thread)), library: await this.listStyles(input) }
  }

  async styleDetail(input) {
    const style = await this.styles.get(input?.name)
    if (!style) return { error: { code: 'not-found', message: '这个风格已经不存在了。' } }
    const refs = []
    for (const rel of style.refs) refs.push(await readStyleImage(style, rel))
    return { style: { ...publicStyle(style, await this.styleCover(style)), guide: style.guide, refs: refs.filter(Boolean) } }
  }

  async saveStyleFromPanel(input) {
    const refImages = []
    for (const id of Array.isArray(input.refAssetIds) ? input.refAssetIds.slice(0, 6) : []) {
      const found = this.engine.locate(id)
      if (found) refImages.push(await readAssetOriginal(found.asset))
    }
    for (const url of Array.isArray(input.refImages) ? input.refImages.slice(0, 6) : []) {
      if (typeof url === 'string' && url.startsWith('data:image/')) refImages.push(url)
    }
    let coverImage = ''
    if (input.coverAssetId) {
      const found = this.engine.locate(input.coverAssetId)
      if (found) coverImage = await readAssetOriginal(found.asset)
    }
    const result = await saveStyle({
      name: input.name,
      title: input.title,
      prompt: input.prompt,
      summary: input.summary,
      tags: input.tags,
      negative: input.negative,
      ratio: input.ratio,
      prefer: input.prefer,
      category: input.category,
      refImages,
      coverImage,
      replaceRefs: input.replaceRefs === true,
    }, { overwrite: input.overwrite === true })
    this.styles.invalidate()
    return { saved: result, ...(await this.listStyles(input)) }
  }

  async deleteStyleFromPanel(input) {
    const result = await deleteStyle(input?.name)
    this.styles.invalidate()
    return { deleted: result, ...(await this.listStyles(input)) }
  }

  async select(input) {
    const session = input.sessionId ? this.sessionById(input.sessionId) : this.activeSession()
    const generation = projectGenerations(this.state, session).find(item => item.id === input.generationId)
    if (!generation) return { error: { code: 'not-found', message: '这一轮已经不存在了。' } }
    const asset = input.assetId
      ? generation.assets?.find(item => item.id === input.assetId)
      : generation.assets?.[0]
    if (input.assetId && !asset) return { error: { code: 'not-found', message: '这张图已经不存在了。' } }
    session.selectedGenerationId = generation.id
    session.selectedAssetId = asset?.id || ''
    session.updatedAt = Date.now()
    await saveState(this.state)
    return { session: await this.serializeSession(session, input.previewFiles) }
  }

  async exportAsset(input) {
    const session = input.sessionId ? this.sessionById(input.sessionId) : this.activeSession()
    const generation = projectGenerations(this.state, session).find(item => item.id === input.generationId)
    const asset = generation?.assets?.find(item => item.id === input.assetId)
    if (!asset) return { error: { code: 'not-found', message: '这张图已经不存在了。' } }
    const dataUrl = await readAssetOriginal(asset)
    const real = /^data:(image\/[a-z]+);/u.exec(dataUrl)?.[1] || asset.mime
    const ext = real === 'image/png' ? '.png' : real === 'image/webp' ? '.webp' : '.jpg'
    const safeTitle = String(session.title || 'image-workbench').replace(/[\\/:*?"<>|]+/gu, '-').slice(0, 40)
    return {
      dataUrl,
      name: `${safeTitle}-${asset.label || 'image'}${ext}`,
    }
  }

  async archiveSession(input) {
    const target = this.sessionById(input.sessionId)
    if (!target) return { error: { code: 'not-found', message: '这个创作已经不存在了。' } }
    if (typeof input.archived !== 'boolean') return { error: { code: 'invalid-request', message: '请选择归档或恢复。' } }
    if (Boolean(target.archivedAt) !== input.archived) {
      if (input.archived) target.archivedAt = Date.now()
      else delete target.archivedAt
    }
    const active = this.activeSession()
    await saveState(this.state)
    return { app: await this.appView(), session: await this.serializeSession(active, input.previewFiles) }
  }

  async deleteSession(input) {
    const index = this.state.sessions.findIndex(session => session.id === input.sessionId)
    if (index < 0) return { error: { code: 'not-found', message: '这个创作已经不存在了。' } }
    this.state.sessions.splice(index, 1)
    const active = this.activeSession()
    await saveState(this.state)
    return { app: await this.appView(), session: await this.serializeSession(active, input.previewFiles) }
  }
}

Remote(ImageWorkbench.prototype.request, {
  name: 'request',
  private: false,
  static: false,
  addInitializer(initializer) {
    markRequest = initializer
  },
})

export default ImageWorkbench
