import { Service } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { realpath, stat } from 'node:fs/promises'
import { basename, join, resolve as resolvePath, sep } from 'node:path'
import { SERVICE } from './typert.js'
import { buildPlan, buildTask } from './prompt.js'
import { createProjectCommands } from './project-commands.js'
import { requireMediaDesk } from './media-desk.js'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {projectBuild} from './project-production.js'
import {createGenerationTool, GENERATION_GUIDE, GENERATION_TOOL, generatedVersions} from './video-generation.js'
import {projectKey} from './native-objects.js'
import {installNativeVideo,nativeRequest,queueAnalysis,queueRemakeQuote} from './native-video.js'
import { ProductionJobs } from './production-jobs.js'
import { filmPosterOf } from './video-card.js'
import { homedir } from 'node:os'
import { invokeVideoTool, VIDEO_TOOL_NAMES, createVideoTools, ensureSkills, VIDEO_SKILLS, VIDEO_ROUTING } from './video-tools.js'
import { FootageStore } from './footage/store.js'
import { buildVideoPath, listBuilds, projectLocalVideos, readChunk } from './hypit-films.js'
import { executable as findBinary, run as runProcess } from './process.js'
import { summarizeEvents } from './session-access.js'
import { workerActivity } from './worker-activity.js'
import { ChatHistory } from './chat-history.js'
import { createPluginApi } from './plugin-api.js'
import { PluginState } from './plugin-state.js'
import {
  LIMITS,
  detectExecutor,
  detectSkill,
  discoverProjects,
  createProject,
  ensureRoot,
  findHandoffProject,
  nodeStatus,
  readProjectDetail,
  readSource,
  runHypit,
  validateCommandSource,
} from './store.js'

let markRequest

const EXECUTOR_TTL_MS = 60_000

function publicError(error) {
  const code = typeof error?.code === 'string' ? error.code : 'unavailable'
  const message = typeof error?.message === 'string' && error.message.trim()
    ? error.message
    : 'Hypit 工作台暂时无法完成这项操作，请稍后重试。'
  return { code, message }
}

function configuredRoots(config) {
  const raw = config?.roots ?? config?.directory
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
  return list.filter(item => typeof item === 'string' && item.trim()).slice(0, LIMITS.roots)
}

class HypitWorkbench extends TypertRemoteService {
  static inject = ['sessions', 'agents', 'agentDefaultModel', 'llm', 'sessionPersistence','sessionController','workspaceRegistry','sessionTitle','systemPrompt','skills']

  constructor(ctx, config) {
    super(ctx, SERVICE)
    markRequest.call(this)
    this.roots = configuredRoots(config)
    this.allowed = new Set()
    this.executorCache = { at: 0, key: '', value: null }
    this.history = new ChatHistory()
    this.toolNames = [...VIDEO_TOOL_NAMES, GENERATION_TOOL]
    ctx.inject?.(['mediaProviders'], inner => {
      inner.effect?.(() => inner.mediaProviders.registerConsumer({ id: 'hypit-video-generation', label: '视频工作台', kinds: ['video'] }))
    })
    this.installTools()
    this.clips = null
    try {
      const directory = config?.talkingHead?.directory ?? config?.clipDirectory
      if (!directory) throw new Error('实录剪辑缺少存储目录配置')
      const store = new FootageStore(directory, { node: config?.node, python: config?.python })
      this.clips = {
        store,
        init: () => store.init(),
        environment: () => store.environment(),
        dispose: () => store.dispose(),
      }
      ctx.effect?.(() => async () => { await store.dispose() })
    } catch (error) {
      ctx?.logger?.warn?.('video-workbench: 实录剪辑未启用 (%s)', error?.message ?? error)
    }
  }

  async [Service.init]() {
    await this.clips?.init()
    installNativeVideo(this,join(process.env.DSH_HOME || join(homedir(),'.dsh'),'video-workbench'))
    this.exposeForPlugins()
  }

  /**
   * 自媒体工作台 asks, for a project it handed over, whether a finished film
   * exists yet, and copies it into its draft. Only projects created by a
   * handoff (remembered here) or a talking-head clip id are answered.
   *
   *   const vw = globalThis.__dshVideoWorkbenchHost
   *   const film = await vw.latestFilm({ studio: 'hypit', project })   // → { file, mime, label, createdAt } | null
   *
   * Version 5 replaces artStyles/setTalkVisual with animationStyles, and keeps
   * importTalk (without visual) / talkState / createHypit / hypitState /
   * environment: see ./plugin-api.js.
   */
  exposeForPlugins(options) {
    const api = createPluginApi(this, options)
    this.environmentNotes=new Map()
    const hypitState=api.hypitState
    api.hypitState=async input=>{
      const result=await hypitState(input)
      if(result.runtime?.ready===false){
        this.environmentNotes.set(input.project,result.runtime.note || '当前项目的制作环境尚未就绪。')
      }else this.environmentNotes.delete(input.project)
      return result
    }
    const jobs=new ProductionJobs({
      directory:join(process.env.DSH_HOME || join(homedir(),'.dsh'),'video-workbench','production-jobs'),
      service:()=>requireMediaDesk().remake?.production?.(),
      notify:async job=>{
        if (!job.sessionId) return
        const controller=this.ctx.get('sessionController')
        const resolved=await controller.resolveAgent(job.sessionId)
        if (!resolved?.agent) throw Object.assign(new Error('原会话已删除'),{code:'SESSION_GONE'})
        const text=job.stage==='complete' ? '成片已做好并挂回稿子，请用一两句话告诉用户可以查看。' : '这次视频制作失败。请用一两句话告知原因：'+job.reason
        const poster=job.stage==='complete' ? await filmPosterOf(job).catch(()=>'') : ''
        await controller.prompt({requestId:'dsh-wb:v1:video:'+job.jobId,sessionId:job.sessionId,mode:'queue',content:[{type:'text',text:text+'\n工作台回执 '+JSON.stringify({card:{title:job.stage==='complete'?'成片已做好':'制作未完成',summary:job.stage==='complete'?'成片已挂回稿子。':'请查看当前会话中的处理说明。',by:'视频工作台',...(poster&&{thumbs:[poster]})}})}]},AbortSignal.timeout(30000))
      },
    })
    api.pendingRemakeAnalysis=async(id,platform)=>{
      const job=await this.objectJobs?.pendingAnalysis(id,platform)
      return job && {id:job.id,startedAt:job.startedAt}
    }
    api.startProduction=input=>jobs.start(input)
    api.queueRemakeQuote=({sessionId,...input})=>queueRemakeQuote(this,input,sessionId)
    api.invokeTool=(name,args,exec)=>invokeVideoTool(this.agentVideoTools(),name,args,exec)
    this.ctx?.effect?.(()=>()=>jobs.stop())
    jobs.recover().catch(error=>this.ctx.logger?.warn?.('恢复制作任务失败：%s',error.message))
    globalThis.__dshVideoWorkbenchHost = api
    this.ctx?.effect?.(() => () => { if (globalThis.__dshVideoWorkbenchHost === api) delete globalThis.__dshVideoWorkbenchHost })
  }

  /** Roots the panel scanned last and the tasks waiting for its assistant (see ./plugin-state.js). */
  handoffState() {
    this.pluginState ??= new PluginState()
    return this.pluginState
  }

  async latestFilm(input = {}) {
    if (input.studio === 'talking-head') {
      if (!this.clips || typeof input.project !== 'string' || !input.project) return null
      const project = await this.clips.store.get(input.project).catch(() => null)
      const version = project?.versions?.at(-1)
      let clipFilm = null
      if (version) {
        const file = join(this.clips.store.root(project.id), 'outputs', version.id + '.mp4')
        const info = await stat(file).catch(() => null)
        if (info?.isFile()) clipFilm = { file, mime: 'video/mp4', label: version.label || '口播成片', createdAt: version.createdAt, bytes: info.size }
      }
      const generated = this.native && (await generatedVersions(this.native.base, { id: 'clip:' + input.project, kind: 'clip' })).at(-1)
      if (generated && (!clipFilm || generated.createdAt > (Date.parse(clipFilm.createdAt) || 0))) {
        const info = await stat(generated.file).catch(() => null)
        if (info?.isFile()) return { file: generated.file, mime: generated.mime, label: generated.label, createdAt: new Date(generated.createdAt).toISOString(), bytes: info.size, generated: true }
      }
      return clipFilm
    }
    const root = typeof input.project === 'string' ? input.project : ''
    if (!root) return null
    if (!this.allowed.has(root)) {
      const targetReal = await realpath(root).catch(() => '')
      const underConfiguredRoot = targetReal && (await Promise.all((this.roots || []).map(async r => {
        const baseReal = await realpath(r).catch(() => '')
        return Boolean(baseReal && (targetReal === baseReal || targetReal.startsWith(baseReal + sep)))
      }))).some(Boolean)
      const info = underConfiguredRoot ? await stat(targetReal).catch(() => null) : null
      if (!info?.isDirectory()) return null
      this.allowed.add(root)
    }
    const [generatedList, builds, localList] = await Promise.all([
      this.native ? generatedVersions(this.native.base, { id: projectKey(root), kind: 'project' }) : [],
      listBuilds(root),
      projectLocalVideos(root),
    ])
    const generated = generatedList.at(-1)
    const build = builds.find(item => item.outcome === 'complete' && item.video) || builds.find(item => item.video)
    const localVideo = localList.at(-1)
    const candidates = []
    if (generated) {
      const info = await stat(generated.file).catch(() => null)
      if (info?.isFile()) candidates.push({ ts: generated.createdAt || 0, value: { file: generated.file, mime: generated.mime, label: generated.label, createdAt: new Date(generated.createdAt).toISOString(), bytes: info.size, generated: true } })
    }
    if (build) {
      const { file, mediaType } = await buildVideoPath(root, build.id)
      const info = await stat(file).catch(() => null)
      if (info?.isFile()) candidates.push({ ts: Date.parse(build.finishedAt) || 0, value: { file, mime: mediaType, label: build.targets?.[0] || 'Hypit 成片', createdAt: build.finishedAt, bytes: info.size } })
    }
    if (localVideo) {
      candidates.push({ ts: localVideo.createdAt || 0, value: { file: localVideo.file, mime: localVideo.mime, label: localVideo.label, createdAt: new Date(localVideo.createdAt).toISOString(), bytes: localVideo.bytes, localAnimation: Boolean(localVideo.localAnimation) } })
    }
    if (!candidates.length) return null
    candidates.sort((a, b) => b.ts - a.ts)
    return candidates[0].value
  }

  /**
   * Tools live on the agent that runs a conversation, not on the plugin scope:
   * register them for every existing agent and for each one created later.
   */
  agentVideoTools(project) {
    const tools=createVideoTools({defineTool,pendingAnalysis:(id,p)=>this.objectJobs?.pendingAnalysis(id,p),projectBuild:(object,args,sid)=>projectBuild(this,object,args,sid), boundVideo:exec=>this.native?.sessions[exec?.agent?.session?.id], queueAnalysis:(args,sid,key)=>queueAnalysis(this,args,sid,key),queueQuote:(args,sid)=>queueRemakeQuote(this,args,sid),logger:this.ctx?.logger,projectTools:createProjectCommands(this.roots || [],{project})})
    return [...tools,createGenerationTool(defineTool,this)]
  }

  installTools() {
    const root = this.ctx
    if (!root?.inject) {
      this.toolsMounted = false
      return
    }
    const done = new WeakSet()
    try { root.effect?.(() => ensureSkills(VIDEO_SKILLS, root.logger, 'hypit-workbench')) } catch {}
    root.inject(['systemPrompt'], scope => {
      try { scope.systemPrompt.context({ name: 'video-workbench:remake-routing', order: 236, interpolate: false, text: () => VIDEO_ROUTING + '\n' + GENERATION_GUIDE }) } catch (error) { root.logger?.warn?.('hypit-workbench: routing note failed (%s)', error?.message ?? error) }
    })
    const register = agent => {
      if (!agent?.ctx?.tools?.register || done.has(agent)) return
      done.add(agent)
      try {
        const cwd = agent.session?.cwd || agent.cwd
        const project = this.allowed.has(cwd) ? cwd : undefined
        // The remake tools (技能优先) go on every conversation with the Hypit ones: a remake can be
        // asked for from an ordinary chat, the media desk or the voice workbench.
        for (const tool of this.agentVideoTools(project)) {
          const registry = agent.ctx.tools
          if (registry.accessAllowed?.(tool.name, agent) === false || registry.get?.(tool.name, agent)) continue
          const dispose = registry.register(tool)
          if (typeof dispose === 'function') root.effect(() => dispose)
        }
        this.toolsMounted = true
      } catch (error) {
        root.logger?.warn?.('hypit-workbench: agent tool registration failed (%s)', error?.message ?? error)
      }
    }
    this.toolsMounted = false
    root.inject(['tools', 'agents'], scope => {
      for (const agent of scope.agents.list()) register(agent)
      scope.on('agent/created', ({ agent }) => register(agent))
      this.toolsMounted = scope.agents.list().length > 0
    })
  }

  async request(input, signal = AbortSignal.timeout(60_000)) {
    const principal = this.ctx?.invocation?.peer?.principal
    if (principal && principal.kind !== 'owner') {
      return { error: { code: 'forbidden', message: '仅当前应用所有者可以查看本地视频项目。' } }
    }
    try {
      return await this.dispatch(input, signal)
    } catch (error) {
      if (signal?.aborted) return { error: { code: 'aborted', message: '这次读取已取消。' } }
      return { error: publicError(error) }
    }
  }

  async dispatch(input, signal) {
    signal?.throwIfAborted()
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.op !== 'string') {
      return { error: { code: 'invalid-request', message: '这项操作无法识别。' } }
    }
    if (input.op.startsWith('native-'))return nativeRequest(this,input,signal)
    if (input.op.startsWith('chat-') && !['chat-answer','chat-poll'].includes(input.op))throw Error('以前的对话仅供查看。')
    if (input.op === 'overview') return await this.overview(input, signal)
    if (input.op === 'th_media') return await this.clipMedia(input, signal)
    if (input.op === 'builds') {
      const root = await this.requireProject(input?.path, signal)
      const builds = await listBuilds(root)
      return { builds: builds.map(({ dir, ...rest }) => rest) }
    }
    if (input.op === 'build-media') {
      const root = await this.requireProject(input?.path, signal)
      const { file, mediaType } = await buildVideoPath(root, input.buildId, input.which)
      return await readChunk(file, input.offset ?? 0, mediaType)
    }
    if (input.op === 'film-poster') {
      const root = await this.requireProject(input?.path, signal)
      const file = input.buildId ? (await buildVideoPath(root, input.buildId)).file : this.projectVideo(root, input.rel)
      return { source: await this.posterFor(file, signal) }
    }
    if (input.op === 'result-media') {
      const root = await this.requireProject(input?.path, signal)
      const file = this.projectVideo(root, input.rel)
      return await readChunk(file, input.offset ?? 0, /\.webm$/iu.test(file) ? 'video/webm' : 'video/mp4')
    }
    if (input.op === 'models-debug') return await this.debugModelDump()
    if (input.op === 'models') return await this.models()
    if (input.op === 'project') return await this.project(input, signal)
    if (input.op === 'handoff-project') {
      const remembered = this.lastRoots ?? await this.handoffState().roots().catch(() => [])
      const roots = [...new Set([...this.roots, ...(remembered || [])])]
      const path = this.allowed.has(input.path) ? input.path : await findHandoffProject(input.path, roots)
      if (!path) throw Object.assign(new Error('原工程不在已配置的 Hypit 项目目录中。'), { code: 'unknown-project' })
      this.allowed.add(path)
      return await this.project({ path }, signal)
    }
    if (input.op === 'source') return await this.source(input, signal)
    if (input.op === 'compose') return await this.compose(input, signal)
    if (input.op === 'check') return await this.check(input, signal)
    if (input.op === 'plan') return await this.plan(input, signal)
    if (input.op === 'chat') return await this.chat(input, signal)
    if (input.op === 'chat-poll') return await this.chatPoll(input, signal)
    if (input.op === 'chat-answer') return await this.chatAnswer(input, signal)
    if (input.op === 'create') return await this.create(input, signal)
    if (input.op === 'handoff-task') {
      // A task another plugin left for this project or clip. The panel reads it,
      // puts it into the assistant's input, then reports `done` so it shows once.
      const target = await this.resolveTarget(input, signal)
      if (input.done === true) {
        await this.handoffState().clearTask(target.key)
        return { task: '' }
      }
      return { task: await this.handoffState().task(target.key) }
    }
    return { error: { code: 'invalid-request', message: '这项操作无法识别。' } }
  }

  async models() {
    const selection = (() => { try { return this.ctx.agentDefaultModel.currentSelection() } catch { return null } })()
    let providers = []
    try { providers = (await this.ctx.llm.listProviders()) ?? [] } catch {}
    const catalog = []
    for (const provider of providers) {
      const id = provider.id ?? provider.name
      let models = []
      try { models = (await this.ctx.llm.listModels(id)) ?? [] } catch {}
      catalog.push({ id, name: provider.name ?? id, models: models.map(model => ({
        id: model.model ?? model.id ?? model.name,
        label: model.label ?? model.name ?? model.model ?? model.id,
        efforts: model.reasoningEfforts ?? model.reasoningEffortOptions ?? [],
        defaultEffort: model.defaultReasoningEffort ?? null,
      })) })
    }
    return { selection, providers: catalog, current: selection }
  }

  async debugModelDump() {
    const names = object => {
      if (!object || (typeof object !== 'object' && typeof object !== 'function')) return null
      const own = Object.getOwnPropertyNames(Object.getPrototypeOf(object) ?? {}).filter(name => name !== 'constructor')
      return [...new Set([...own, ...Object.keys(object)])].slice(0, 40)
    }
    const ctx = this.ctx
    const report = { selection: null, services: {} }
    try { report.selection = ctx.agentDefaultModel.currentSelection() } catch (reason) { report.selection = String(reason) }
    try { report.config = ctx.agentDefaultModel.config } catch (reason) { report.config = String(reason) }
    try {
      const llm = ctx.llm
      report.providers = await llm.listProviders()
      report.configurable = await llm.listConfigurableProviders?.()
      for (const provider of report.providers ?? []) {
        const id = provider.id ?? provider.name
        try { await llm.discoverModels?.(id) } catch {}
        try { report['models:' + id] = await llm.listModels(id) } catch (reason) { report['models:' + id] = 'ERR ' + String(reason).slice(0, 160) }
      }
      try { report.info = await llm.resolveModelInfo?.({ provider: 'deepseek-official', model: 'deepseek-flash' }) } catch (reason) { report.info = 'ERR ' + String(reason).slice(0, 160) }
      report.llmCalls = {}
      for (const method of ['list', 'listModels', 'models', 'providers', 'catalog', 'available', 'options']) {
        if (typeof llm?.[method] !== 'function') { report.llmCalls[method] = 'n/a'; continue }
        try {
          const value = await llm[method]()
          report.llmCalls[method] = JSON.parse(JSON.stringify(value)).slice?.(0, 20) ?? value
        } catch (reason) { report.llmCalls[method] = 'ERR ' + String(reason).slice(0, 120) }
      }
    } catch (reason) { report.llmError = String(reason) }
    for (const name of ['agentDefaultModel', 'llm', 'models', 'providers', 'agents', 'sessions']) {
      try { report.services[name] = names(ctx[name]) } catch (reason) { report.services[name] = String(reason) }
    }
    return report
  }

  async overview(input, signal) {
    const requested = Array.isArray(input?.roots)
      ? input.roots.filter(item => typeof item === 'string' && item.trim()).slice(0, LIMITS.roots)
      : []
    const raw = requested.length ? requested : this.roots
    const roots = []
    const problems = []
    const projectRoots = []

    for (const item of raw) {
      signal?.throwIfAborted()
      const checked = await ensureRoot(item)
      if (!checked.ok) {
        roots.push({
          path: checked.path || String(item),
          ok: false,
          created: false,
          error: checked.error,
          projects: [],
          truncated: false,
        })
        problems.push({ root: checked.path || String(item), message: checked.error })
        continue
      }
      this.scannedRoots ??= new Set()
      this.scannedRoots.add(checked.path)
      const found = await discoverProjects(checked.path)
      for (const project of found.projects) {
        this.allowed.add(project.root)
        projectRoots.push(project.root)
      }
      for (const problem of found.problems) problems.push(problem)
      roots.push({
        path: checked.path,
        ok: true,
        created: checked.created === true,
        error: '',
        projects: found.projects,
        truncated: found.truncated,
      })
    }

    // Projects made for other plugins (createHypit) go where the panel looks.
    this.lastRoots = roots.filter(root => root.ok).map(root => root.path)
    this.handoffState().setRoots(this.lastRoots).catch(() => {})

    const key = projectRoots.slice().sort().join('\n')
    let executor = this.executorCache.value
    if (!executor || this.executorCache.key !== key || Date.now() - this.executorCache.at > EXECUTOR_TTL_MS) {
      executor = await detectExecutor(projectRoots)
      this.executorCache = { at: Date.now(), key, value: executor }
    }

    return {
      sampledAt: new Date().toISOString(),
      roots,
      problems,
      executor,
      tools: this.toolNames,
      toolsMounted: this.toolsMounted === true,
      skill: await detectSkill(),
      node: nodeStatus(),
      configured: this.roots,
    }
  }

  async create(input, signal) {
    signal?.throwIfAborted()
    const root = typeof input?.root === 'string' ? input.root : ''
    if (!this.scannedRoots?.has(root)) {
      throw Object.assign(new Error('只能在已扫描的根目录里新建项目，请先扫描。'), { code: 'invalid-root' })
    }
    const made = await createProject(root, input?.name, input?.brief)
    this.allowed.add(made.root)
    await this.handoffState().setSource(made.root, { kind: 'standalone' })
    return made
  }

  /** Fallback chunked media streaming for footage clips (`th_media`). */
  async clipMedia(input, signal) {
    if (!this.clips) throw Object.assign(new Error('实录剪辑未启用。'), { code: 'unavailable' })
    return this.clips.store.media(input, signal)
  }

  projectVideo(root, raw) {
    const rel = String(raw ?? '')
    const file = resolvePath(root, rel)
    if (!rel || rel.includes('\\') || !file.startsWith(root + sep) || !/\.(mp4|mov|webm|m4v)$/iu.test(rel)) {
      throw Object.assign(new Error('只能读取项目里的视频文件。'), { code: 'invalid-source' })
    }
    return file
  }

  /** A cover frame (JPEG data URL), grabbed once per file version with ffmpeg. */
  async posterFor(file, signal) {
    const info = await import('node:fs/promises').then(fs => fs.stat(file))
    const key = `${file}:${info.size}:${info.mtimeMs}`
    this.posters ??= new Map()
    if (this.posters.has(key)) return this.posters.get(key)
    const { mkdtemp, readFile: read, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const dir = await mkdtemp(join(tmpdir(), 'vw-poster-'))
    try {
      const out = join(dir, 'poster.jpg')
      const ffmpeg = findBinary('ffmpeg')
      // Skip a black first frame: try ~30% in, fall back to the first frame.
      for (const at of ['0.3', '0']) {
        try {
          await runProcess(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', at === '0' ? '0' : String(Math.max(0.5, Math.min(4, (await this.duration(file)) * 0.3))), '-i', file, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '4', out], { signal, timeout: 20000 })
          const bytes = await read(out)
          if (bytes.length > 1500) {
            const source = 'data:image/jpeg;base64,' + bytes.toString('base64')
            if (this.posters.size > 60) this.posters.clear()
            this.posters.set(key, source)
            return source
          }
        } catch {}
      }
      throw Object.assign(new Error('取不到封面画面。'), { code: 'unavailable' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  async duration(file) {
    try {
      const out = await runProcess(findBinary('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 10000 })
      const value = Number(out.trim())
      return Number.isFinite(value) ? value : 3
    } catch { return 3 }
  }

  async requireProject(path, signal) {
    const id = typeof path === 'string' ? path.trim() : ''
    if (!id) throw Object.assign(new Error('还没有选择视频项目。'), { code: 'unknown-project' })
    if (!this.allowed.has(id)) {
      throw Object.assign(new Error('这个项目不在最近一次扫描结果里，请先刷新项目列表。'), { code: 'unknown-project' })
    }
    signal?.throwIfAborted()
    return id
  }

  async project(input, signal) {
    const root = await this.requireProject(input?.path, signal)
    const detail = await readProjectDetail(root)
    const builds = await listBuilds(root).catch(() => [])
    const sizes = new Set(builds.map(build => build.video.bytes))
    const exports = (detail.results ?? []).filter(item => /\.(mp4|mov|webm|m4v)$/iu.test(item.rel) && !sizes.has(item.bytes))
    const films = builds.length + exports.length
    return { ...detail, builds: builds.length, films, counts: { ...detail.counts, result: films || detail.counts?.result || 0 } }
  }

  async source(input, signal) {
    const root = await this.requireProject(input?.path, signal)
    return await readSource(root, input?.rel)
  }

  async executorFor(signal, root) {
    signal?.throwIfAborted()
    const cached = this.executorCache.value
    if (cached?.found && cached.path && !cached.error) return cached
    const fresh = await detectExecutor(root ? [root] : [])
    this.executorCache = { at: Date.now(), key: root ?? '', value: fresh }
    if (!fresh.found || !fresh.path) {
      throw Object.assign(
        new Error('没找到 hypit 执行器。先安装：npm install --global @hypit/hypit --registry=https://registry.npmjs.org'),
        { code: 'executor-missing' },
      )
    }
    return fresh
  }

  async command(input, signal, mode) {
    const root = await this.requireProject(input?.path, signal)
    const rel = validateCommandSource(input?.rel, mode)
    const executor = await this.executorFor(signal, root)
    const args = mode === 'check' ? ['check', rel] : ['plan', rel]
    const result = await runHypit(executor.path, args, { cwd: root })
    return { ...result, mode, rel, command: `hypit ${args.join(' ')}` }
  }

  async check(input, signal) {
    return await this.command(input, signal, 'check')
  }

  async plan(input, signal) {
    return await this.command(input, signal, 'plan')
  }

  /**
   * The panel's own conversation: a private agent bound to a subagent session,
   * so nothing is added to the user's workspace or session list. Turns run in
   * the background; the panel polls `chat-poll` for progress.
   */
  /**
   * A chat target is a scanned Hypit project (`path`). Returns { key, cwd, kind }.
   */
  async resolveTarget(input, signal) {
    const root = await this.requireProject(input?.path, signal)
    return { key: root, cwd: root, kind: 'hypit' }
  }

  /**
   * The live conversation for a target. With `sessionId`, reopen that past
   * conversation (host session restored from disk); otherwise reuse the live
   * one, else reopen the most recent one, else start fresh. `fresh: true`
   * always starts a new conversation.
   */
  async chat(input) {return this.native.worker(input)}
  async chatPoll(input,signal) {
    const live=await this.native?.projectChat(input)
    if(live)return live
    const target=await this.resolveTarget(input,signal)
    const entry=input.sessionId?await this.history.get(target.key,input.sessionId):await this.history.latest(target.key)
    const events=entry && await this.readSessionEvents(entry.sessionId,signal)
    const activity=events && workerActivity(events,input)
    return events?{...summarizeEvents(events),sessionId:entry.sessionId,running:false,cold:true,exists:true,cursor:0,question:null,...(activity && {activity})}:{messages:[],running:false,exists:false}
  }

  /** Read a persisted session's events; null when it is gone. */
  async readSessionEvents(sessionId, signal) {
    const live = this.ctx.sessions?.get?.(sessionId)
    if (live?.snapshotEvents) return live.snapshotEvents()
    const persistence = this.ctx.get?.('sessionPersistence')
    if (!persistence) return null
    let handle
    try {
      handle = await persistence.open(sessionId, 'read', { signal })
      const result = await handle.read(0, Number.MAX_SAFE_INTEGER, { signal })
      return result?.events ?? []
    } catch {
      return null
    } finally {
      try { await handle?.close?.() } catch {}
    }
  }

  async chatAnswer(input) {return this.native.answer(input)}

}

Remote(HypitWorkbench.prototype.request, {
  name: 'request',
  private: false,
  static: false,
  addInitializer(initializer) {
    markRequest = initializer
  },
})

export default HypitWorkbench
