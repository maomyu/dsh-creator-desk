import {resultShots} from './result-model.js'
import { installStageSkills } from './stage-skills.js'
import { deskRules, draftContext, professionalView, installDeskRules, rulesDigest } from './desk-instructions.js'
import { thisWeek } from './week.js'
import { onceOpen, openHome } from './week-open.js'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DeskStore, PLATFORMS, kickoffOf, sniffMedia } from './desk.js'
import { createDeskTools, deskGuide, TOOL_NAMES } from './tools.js'
import { createSkillTools, SKILL_ROUTING, SKILL_TOOL_NAMES } from './skill-tools.js'
import { createSkillNoteTool, hasPanelMessage, normalizeAnswers, sendTurn, summarizeEvents, titleFrom } from './panel.js'
import { conversationRows, createConversationProgress, hasUnfinishedQuote } from './session-progress.js'
import { filmHistoryRow } from './film-history.js'
import { nativeDraftTaskRows } from './native-draft-tasks.js'
import { resolveUserFile } from './user-file.js'
import { keepNativeOriginal, latestUserMessage } from './native-original.js'
import { readDeskSkills, skillsDirectory } from './skill-list.js'
import { homedir } from 'node:os'
import { readdir, readFile } from 'node:fs/promises'
import { createSkillProvider, OWN_SKILLS, readOwnSkills } from './skills.js'
import { PublisherStore } from './publish/store.js'
import { createTools as createPublishTools, ROUTING as PUBLISH_ROUTING } from './publish/tools.js'
import { ownerGate, ownerToolFactory } from './publish/owner.js'
import { allowFilmDelivery } from './publish/film-delivery.js'
import { studios } from './studio-delivery.js'
import { VideoDelegations } from './video-delegation.js'
import { PresentedFilms } from './presented-films.js'
import { SERVICE } from './typert.js'
import { collectFilm, makePictures, platformPackage, wechatPackage } from './produce.js'
import { localAccess, reveal } from './local-access.js'
import { fileRoute, ORIGINAL_MEDIA_PATH } from './local-file.js'
import { finalPreview } from './stage/final-preview.js'
import { originalMedia } from './original-media-route.js'
import { createInboxAsset } from './inbox-asset.js'
import { filmOf, kindOf, packageKey, packageState, pictureGate, polledFilmJob, versionMark } from './flow.js'
import { narrationView } from './narration.js'
import { Making } from './making.js'
import { requirePeer } from './peers.js'
import { attachStudios } from './studios/hosts.js'
import { hostApi, optionalHost, setLocalHost } from './hosts.js'
import { DeskRadar } from './radar/desk-radar.js'
import { ROUTING as RADAR_ROUTING } from './radar/tools.js'
import { inboxState } from './radar/inbox-state.js'
import { SessionHub } from './session-hub.js'
import { refreshSourceLink } from './origin-refresh.js'
import { noticePrefix } from './shell/notifications.js'
import { activityText, recordPictureActivity } from './workbench-activity.js'
let markRequest

// 技能随插件包走（own-skills/，见 skills.js）：注册进 DSH 的技能目录，不再从 DSH Deck 装。
const DESK_SKILLS = () => readOwnSkills().map((skill) => skill.name).sort()

const fail = (code, message) => Object.assign(new Error(message), { code })
const need = (ok, code, message) => { if (!ok) throw fail(code, message) }
// Told to every desk session in the main column: pages and links open beside the conversation.
const MAIN_COLUMN_NOTE = [
  '- 成稿区预览当前对话做出的成品。素材、方案、修改要求和制作确认都在当前对话中处理。',
  '- 查看复刻进度、逐镜方案或首次派单都在当前对话的任务卡。点「逐镜方案」就在这里对照原片和新片。成片、图文和旁白回到成稿区预览。需要决定的事在当前对话用原生提问卡处理。',
  '- 请用户把原视频或原图发到当前对话，可拖到 DSH 的消息输入框。优先复用已保存的素材；有明确的使用或替换要求时，把附件 id（形如 sha256:…）原样传给 desk_origin 的 file / files，或 desk_pictures 的 file，不要向用户要路径。',
  '- 研究用爆款雷达 radar_collect，读取已有资料用 radar_library；作图用 image-workbench 技能，稿件配图走 desk_pictures 回填；分轨和配音用声音工作台 voice_separate / voice_narrate / voice_clone，查音色用 voice_narrate(op="voices")；视频制作分四条管线：讲解动画（竖屏 1080×1920，走 dshdesk-video-animation）、实录剪辑（口播与录屏逐句粗剪 + dshdesk-video-build 精剪）、一比一复刻（video_* 与 Hypit）、AI 生视频与成片交付。',
  '- 原帖链接仅用 desk_origin(op="link") 记录出处。参考视频用 desk_origin(op="video") 读取已上传的原片；本人录制用 desk_origin(op="video", sourceRole="take") 保存。desk_origin audio 与 voice_separate 均支持参考原片或本人录制，两者都有时按用户意图明确 sourceRole。采用去人声轨用 desk_origin use-background 带已试听的 separationId；上传的新伴奏走 video_assets role=bgm。',
  '- 回复里提到网页链接时，原样写出完整链接（含 ? 后面的参数），用户点了会在右边的浏览器 tab 打开。',
  '- 用户在写稿中补充的账号方向、受众或写法，先在当前会话中用于写作。只有用户明确要求记入长期资料才写大脑。需要引用证据时，优先逐字引用最近一条支持结论的完整用户消息；同一短句出现多次就换成能唯一定位的原话。没有可定位的用户原话时请用户确认；实际保存成功后再说已保存。',
].join('\n')

const publicError = (e) => ({ code: e?.code || 'FAILED', message: e?.message || '没有完成，请稍后再试。' })

export default class CreatorDesk extends TypertRemoteService {
  static inject = ['agents', 'tools', 'sessions', 'agentDefaultModel', 'sessionPersistence', 'sessionController', 'workspaceRegistry', 'sessionTitle', 'systemPrompt', 'skills', 'workingDirectory']

  constructor(ctx, config = {}) {
    super(ctx, SERVICE)
    markRequest.call(this)
    need(typeof config.directory === 'string', 'BAD_DIRECTORY', '自媒体工作台需要一个存储目录。')
    this.directory = config.directory
    this.desk = new DeskStore(config.directory)
    const reportFilmError = error => ctx.logger?.warn?.('creator-desk: 对话成片接收失败 (%s)', error?.code || error?.message)
    const delegationOptions = { desk: this.desk, host: () => ctx.get('subagents'), report: reportFilmError,
      resolveFile: ref => resolveUserFile(ref, { dataRoots: [dirname(this.directory)] }),
      readChild: async id => {
        const header = ctx.sessions.get(id)?.header || (await ctx.sessionPersistence.stat(id))?.header
        return header && { header, live: Boolean(ctx.agents.get(id)), events: await this.readSessionEvents(id) }
      },
    }
    this.videoDelegations = new VideoDelegations(delegationOptions)
    this.delegations = [this.videoDelegations, ...Object.values(studios).map(studio => new VideoDelegations({ ...delegationOptions, studio }))]
    this.presentedFilms = new PresentedFilms(this.desk, async sessionId => {
      const live = ctx.sessions?.get?.(sessionId)
      const header = live?.header || (await ctx.sessionPersistence?.stat?.(sessionId))?.header
      if (!header) return null
      if (header.origin === 'subagent') return []
      return this.readSessionEvents(sessionId)
    }, reportFilmError, id => ctx.get('sessionQuery')?.inspectSession(id, session => ({
      header:session.header, events:session.snapshotEvents(session.inheritedEventCount || 0, session.seq),
    })))
    ctx.on('session/event', (session, event) => {
      void this.presentedFilms.event(session, event).catch(reportFilmError)
    })
    this.conversationProgress = createConversationProgress(ctx)
    ctx.inject(['connection'], scope => scope.effect(() => scope.connection.fetch.register({
      path: '/' + ORIGINAL_MEDIA_PATH, methods: ['GET', 'HEAD'], requestBody: 'buffered',
      fetch: request => originalMedia(request, join(this.directory, 'media')),
    })))
    ctx.inject(['connection'], scope => scope.effect(() => scope.connection.fetch.register({
      path: '/api/media-desk/inbox.js', methods: ['GET', 'HEAD'], requestBody: 'buffered',
      fetch: createInboxAsset(),
    })))
    for (const name of ['image', 'desk', 'video', 'voice']) {
      const asset = createInboxAsset(new URL('../dist/' + name + '.css', import.meta.url))
      ctx.inject(['connection'], scope => scope.effect(() => scope.connection.fetch.register({
        path: '/api/media-desk/' + name + '.css', methods: ['GET', 'HEAD'], requestBody: 'buffered',
        fetch: async request => {
          const response = await asset(request)
          response.headers.set('Content-Type', 'text/css; charset=utf-8')
          return response
        },
      })))
    }
    // 技能随插件包走（照知流 Folio）：own-skills/ 里的 dshdesk-* 注册进 DSH 的技能目录。
    if (ctx.skills?.registerProvider) ctx.effect(() => ctx.skills.registerProvider(() => createSkillProvider()))
    this.chats = new Map() // draftId → live chat
    this.pictureJobs = new Set()
    this.panelAgents = new WeakMap() // agent → draftId
    // On unload (an update, or the plugin switched off) every panel conversation lets go of its session file.
    ctx.effect(() => () => this.disposeAll(), 'creator-desk: panel chats')
    const hub = () => { try { return ctx.get('mediaProviders') } catch { return undefined } }
    this.hub = hub

    // Publish step: the former 内容分发 code, unchanged, behind the same owner rules.
    const canAccess = ownerGate(ctx)
    this.publisher = new PublisherStore(join(config.directory, 'packages'), {
      hub,
      approve: async (review, access) => access.pageConfirmed === review.revision,
    })
    const publishAccess = async (exec) => {
      // The desk's own panel is the owner by construction; elsewhere the usual checks apply.
      if (!this.panelAgents.has(exec?.agent) && !this.desk.sessionOwner(exec?.agent?.session?.id)) {
        need(exec?.agent && canAccess(exec), 'OWNER_REQUIRED', '发布只允许由本机所有者发起。请由所有者新发一条消息。')
        const principal = exec.agent.ctx?.invocation?.peer?.principal
        need(!principal || principal.kind === 'owner', 'OWNER_REQUIRED', '只有本机所有者可以发布。')
      }
      const scope = exec.agent.ctx
      const fs = scope.get?.('fs') ?? scope.fs
      const cwd = await (scope.get?.('workingDirectory') ?? ctx.workingDirectory)?.ensure?.(exec.agent, exec.signal)
      const registry = ctx.get?.('workspaceRegistry')
      const roots = (registry?.list?.() ?? []).filter((x) => typeof x.path === 'string').map((x) => x.path)
      return { fs, cwd, roots, signal: exec.signal, agent: exec.agent, callId: exec.callId }
    }
    this.publishTools = () => createPublishTools({ defineTool, store: this.publisher, accessFor: publishAccess, hub })

    this.making = new Making({ desk: this.desk, directory: this.directory })
    const produce = { make: (input) => this.startMaking(input), export: (input) => this.exportPackage(input), styles: () => this.making.styles(), origin: (id) => this.making.origin(id),
      videoReference: (input) => this.making.videoReference(input),
      referenceAudio: (input) => this.making.referenceAudio(input),
      saveRecording: (input) => this.making.takeFile({ ...input, role: 'take' }),
      // 用户自己的素材（视频或图片）：先进这一篇的素材区，复刻方案再按它排镜头。
      takeMaterial: (input) => this.making.takeFile({ ...input, role: 'spare' }),
      importOriginalImages: (input) => this.making.importOriginalImages(input),
      useReferenceBackground: (input) => this.making.useReferenceBackground(input),
      registerOriginalLink: (input) => this.making.registerOriginalLink(input),
      originalEvidence: (id, platform) => this.making.originalEvidence(id, platform),
      markBroken: async (d) => { try { await optionalHost('radar').host?.markBroken?.({ evidenceId: d.sample?.evidenceId, deskId: d.id }) } catch {} },
      refreshLink: (input) => this.refreshLink(input),
      // The model asked the user and was told yes: that is the confirmation for this exact version.
      wechat: async ({ draftId, exec }) => { const r = await this.wechatDraft({ draftId, confirm: true }, exec?.signal); return { status: r?.wechat?.status || r?.status || 'draft', account: r?.wechat?.account || '' } },
    }
    const ownerOf = (exec) => this.panelAgents.get(exec?.agent) || this.desk.sessionOwner(exec?.agent?.session?.id) || ''
    installStageSkills(ctx, ownerOf, join(this.directory, 'conversations'))
    const ownsCall = (exec) => {
      const principal = exec?.agent?.ctx?.invocation?.peer?.principal
      if (principal && principal.kind !== 'owner') return false
      // Legacy panel agents can only be created by the owner-only panel RPC.
      return this.panelAgents.has(exec?.agent) || canAccess(exec)
    }
    const ownedDefinition = ownerToolFactory(defineTool, ownsCall, (name, args, exec) =>
      allowFilmDelivery({ desk: this.desk, name, args, exec }).catch(() => false))
    // 技能优先（开发契约.md）: the desk's small functions are tools on every conversation; a tool
    // finds its draft from the call or the conversation it runs in.
    const deskTools = () => [...this.delegations.map(d => d.tool(ownedDefinition)), ...createDeskTools({ defineTool: ownedDefinition, desk: this.desk, draftIdFor: ownerOf, produce }), ...createSkillTools({ defineTool: ownedDefinition, desk: this.desk, draftIdFor: ownerOf, bind: (draftId, exec) => this.adoptDraftSession(draftId, exec).catch(() => {}), produce, resolveFile: (ref) => resolveUserFile(ref, { dataRoots: [dirname(this.directory)] }) })]
    this.deskTools = deskTools
    // 爆款雷达并进工作台（11-23）：找样本、对标账号的数据和工具在这里跑，资料还是 ~/.dsh/viral-radar 那一份。
    this.radar = new DeskRadar({
      directory: config.radarDirectory || join(dirname(config.directory), 'viral-radar'),
      deskDir: config.directory,
      hub,
      desk: this.desk,
      ownerOf: (sessionId) => this.desk.sessionOwner(sessionId) || '',
      kindOf: (id) => this.draftCache.get(id)?.kind || '',
      rename: (sessionId, title) => this.dockSessions.rename(sessionId, title),
    })
    setLocalHost('radar', this.radar.api)
    ctx.effect(() => () => setLocalHost('radar', null))
    const radarAccess = async (exec) => {
      need(ownsCall(exec) || this.desk.sessionOwner(exec?.agent?.session?.id), 'OWNER_REQUIRED', '请由本机所有者在新对话消息中找样本。')
      const principal = exec?.agent?.ctx?.invocation?.peer?.principal
      need(!principal || principal.kind === 'owner', 'OWNER_REQUIRED', '只有本机所有者可以使用资料库。')
    }
    this.radarTools = () => this.radar.tools(defineTool, radarAccess)
    // What every conversation gets. The desk's own conversations get the same set through SessionHub.
    const GLOBAL = new Set(['desk_week', 'desk_write', 'desk_check', 'desk_study', ...SKILL_TOOL_NAMES])
    // For the tools of other plugins (视频工作台的 video_*、声音工作台的 voice_*): the same store
    // and the same remake flow the desk's own page uses, reached in-process. Reads return plain
    // data; nothing here spends money without the confirmation the flow already requires.
    const deskHost = {
      version: 1,
      videoShots: async (id,platform) => {const draft=await this.desk.draft(id);return resultShots(draft,{platform,plan:draft.plans?.[platform],ref:draft.refs?.[platform]})},
      videoObjects: () => this.desk.load(state => state.drafts.flatMap(d => Object.entries(d.remake || {}).filter(([,r])=>r.project).map(([platform,r])=>({
        title:d.title,draftId:d.id,platform,path:r.project
      })))),
      videoSources: () => this.desk.load(state => state.drafts.flatMap(draft => {
        const projects = [...Object.values(draft.jobs || {}), draft.videoJob].filter(job => job?.project)
        return projects.map(job => ({
          target: job.studio === 'talking-head' ? 'clip:' + job.project : job.project,
          source: { kind: 'creator', id: draft.id, title: draft.title }
        }))
      })),
      canAccess: ownsCall,
      openStudy: (sample) => this.desk.openStudy(sample && typeof sample === 'object' ? sample : {}),
      batchFor: (samples, note = '') => this.desk.batchFor(Array.isArray(samples) ? samples : [], String(note || '')),
      // The draft the calling conversation belongs to (a desk conversation), or ''.
      bound: (exec) => ownerOf(exec),
      find: (query) => this.desk.findSummaries({ query: String(query || '') }),
      summary: (id) => this.desk.summary(String(id || '')),
      draft: async (id) => narrationView(await this.desk.draft(String(id || ''))),
      plan: async (id, platform) => (await this.desk.draft(String(id || ''))).plans?.[platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'] || null,
      remakeSource: (id, platform, sourceRole) => this.making.remakeSource(String(id || ''), platform, sourceRole),
      savePlan: (id, platform, plan, options = {}) => this.desk.savePlan(String(id || ''), platform, plan, { final: options.final === true, requireAnalysis: this.making.remakeProduction.supported }),
      takeFile: (input) => this.making.takeFile(input),
      deliverGeneratedFilm: async ({ draftId, platform, file, source = 'MAGI-2 成片', mark = '' } = {}) => {
        if (!draftId || typeof file !== 'string' || !file) return { delivered: false }
        const d = await this.desk.draft(String(draftId))
        const p = platform === 'xiaohongshu' && kindOf(d, 'xiaohongshu').form === 'video'
          ? 'xiaohongshu'
          : (d.platform === 'xiaohongshu' && kindOf(d, 'xiaohongshu').form === 'video' ? 'xiaohongshu' : 'douyin')
        const current = filmOf(d, p)
        if (mark && current?.film === mark) return { delivered: false, mediaId: current.mediaId || '', path: current.path || '' }
        const data = await readFile(file)
        const item = await this.desk.addMedia(d.id, { role: 'video', platform: p, slot: 0, data, source })
        if (mark) await this.desk.noteFilm(d.id, mark, p)
        await this.desk.noteShow(d.id, 'final')
        return { delivered: true, mediaId: item.id, path: item.path }
      },
      audio: (id, platform, role, audio) => this.making.setRemakeAudio(String(id || ''), platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin', role, audio),
      remake: {
        start: (input) => this.making.startRemake(input),
        production: () => this.making.remakeProduction,
        submit: input => {
          const vw = requirePeer('video', this.making.video())
          need(typeof vw.startProduction === 'function', 'NO_VIDEO_WORKBENCH', '内置视频制作服务暂不可用。请重新启用或更新「自媒体工作台」。')
          return vw.startProduction(input)
        },
        followup: (input) => this.making.remakeFollowup(input),
        state: (input) => this.making.remakeState(input),
        prepare: (id, platform) => this.making.remakeProduction.prepare(String(id || ''), platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'),
        action: (input) => this.making.productionAction(input),
      },
      show: (id, part) => this.desk.noteShow(String(id || ''), part),
      // 声音工作台读稿配音前记下当前台词的指纹；采用时把它带回来，改稿后就能判断这段旁白还对不对。
      narrationBinding: (id, platform) => this.desk.narrationBinding(String(id || ''), platform),
      // 声音工作台配音时往稿子上挂「配音中…」标记：{draftId, platform, state: running|done|failed, label}
      voiceProgress: (input) => this.desk.noteVoiceProgress(input && typeof input === 'object' ? input : {})
    }
    globalThis.__dshMediaDeskHost = deskHost
    ctx.effect(() => () => { if (globalThis.__dshMediaDeskHost === deskHost) delete globalThis.__dshMediaDeskHost })
    attachStudios(ctx, config)
    // Sessions of ours from before a restart get their tools and guide as soon as their agent appears.
    void this.dockSessions
    const seen = new WeakSet()
    const register = (agent) => {
      const registry = agent?.ctx?.tools
      if (!registry?.register || seen.has(agent)) return
      seen.add(agent)
      // A desk conversation gets the whole set from SessionHub (with its draft bound); skip it here.
      if (this.desk.sessionOwner(agent?.session?.id) || this.panelAgents.has(agent)) return
      for (const tool of [...this.publishTools(), ...deskTools().filter((t) => GLOBAL.has(t.name)), ...this.radarTools()]) {
        // A tool-free Brain reviewer can hide an already registered tool from
        // get(). Leave restricted scopes alone rather than registering it again.
        if (registry.accessAllowed?.(tool.name, agent) === false || registry.get?.(tool.name, agent)) continue
        try {
          const dispose = registry.register(tool)
          if (typeof dispose === 'function') ctx.effect(() => dispose)
        } catch (error) {
          if (error?.message !== `tool "${tool.name}" is already registered in this scope`) throw error
        }
      }
    }
    for (const agent of ctx.agents.list()) register(agent)
    ctx.on('agent/created', ({ agent }) => register(agent))
    // A new conversation stops being empty as soon as its first turn enters, whichever input sent it.
    const ownerProgress = new WeakMap()
    ctx.effect(() => ctx.systemPrompt.context({name:'creator-desk:progress',order:620,interpolate:false,
      text:({agent})=>ownerProgress.get(agent) || ''}))
    ctx.on('agent/pre-step', async (payload, next) => {
      const result = await next()
      const agent = payload?.agent
      const sessionId = agent?.session?.id
      if (agent) ownerProgress.delete(agent)
      const draftId = sessionId && this.desk.sessionOwner(sessionId)
      if (!draftId || result?.kind !== 'enter') return result
      const principal = agent.ctx?.invocation?.peer?.principal
      if (agent.session.header?.origin !== 'subagent' && (!principal || principal.kind === 'owner')) {
        await this.keepConversationOriginal(draftId, result.messages).catch(() => {})
        const draft = this.draftCache.get(draftId)
        if (draft) {
          try {
            const view = await professionalView(draft,draft.platform,this.making,ctx.logger)
            ownerProgress.set(agent,draftContext(view,sessionId))
          } catch (error) {
            ctx.logger.warn('creator-desk: 专业任务状态读取失败 (%s)', error.code || error.name)
            ownerProgress.set(agent,draftContext(draft,sessionId)+'\n专业工作台实时状态暂不可用，交付前请查原单。')
          }
        }
      }
      await this.desk.clearFresh(this.desk.sessionOwner(sessionId) || draftId, sessionId).catch(() => {})
      return result
    })
    ctx.inject(['mediaProviders'], (scope) => {
      scope.effect(() => scope.mediaProviders.registerConsumer({ id: 'dsh-creator-desk', label: '自媒体工作台', kinds: ['wechat', 'tikhub'] }))
    })
    // 5a 第 5 项：DSH 启动后等视频工作台就绪，接回卡住的成片一次。
    const recoverAtStart = setTimeout(async () => {
      for (let i = 0; i < 20 && typeof this.making.remakeProduction?.recoverFilms !== 'function'; i++) await new Promise((r) => setTimeout(r, 3000))
      this.recoverFilms({ force: true }).catch(() => {})
    }, 6000)
    recoverAtStart.unref?.()
    ctx.effect(() => () => clearTimeout(recoverAtStart))
    ctx.inject(['systemPrompt'], (scope) => {
      scope.systemPrompt.context({ name: 'creator-desk:routing', order: 235, interpolate: false, text: () => SKILL_ROUTING + '\n' + PUBLISH_ROUTING + '\n' + RADAR_ROUTING })
    })
  }

  /**
   * 5a 第 5 项：接回卡在视频工作台的成片。DSH 启动后（等视频工作台就绪）和打开工作台时各跑一次；
   * 逻辑在视频工作台（attachJobFilm 同款），这里只负责什么时候跑。幂等。
   */
  recoverFilms({ force = false } = {}) {
    if (!force && this.recoveredAt && Date.now() - this.recoveredAt < 5 * 60_000) return this.recovering || Promise.resolve(this.lastRecovery || null)
    if (this.recovering) return this.recovering
    this.recovering = (async () => {
      const production = this.making.remakeProduction
      if (typeof production?.recoverFilms !== 'function') return { checked: 0, attached: [], skipped: [], unavailable: true }
      const report = await production.recoverFilms()
      await this.recoverPreparingQuotes()
      this.recoveredAt = Date.now()
      this.lastRecovery = report
      if (report.attached.length) this.ctx.logger?.info?.('creator-desk: 接回成片 %s', report.attached.join(', '))
      return report
    })().finally(() => { this.recovering = null })
    return this.recovering
  }

  async recoverPreparingQuotes() {
    const video = this.making.video()
    if (typeof video?.queueRemakeQuote !== 'function') return
    const archived = new Set(this.ctx.workspaceRegistry?.archivedSessionIds || [])
    const { drafts } = await this.desk.load()
    for (const draft of drafts) {
      const sessionId = draft.sessionId
      if (!sessionId || archived.has(sessionId) || this.desk.sessionOwner(sessionId) !== draft.id) continue
      let events
      for (const [platform, remake] of Object.entries(draft.remake || {})) {
        const preparation = remake?.production
        if (preparation?.stage !== 'preparing' || !preparation.requestId) continue
        events ??= await this.readSessionEvents(sessionId) || []
        if (!hasUnfinishedQuote(events, { draftId: draft.id, platform, since: Date.parse(preparation.at) })) continue
        await video.queueRemakeQuote({ draftId: draft.id, platform, preparationId: preparation.requestId, sessionId, creatorOrigin: true }).catch(error => {
          this.ctx.logger?.warn?.('creator-desk: 无法恢复视频报价 (%s)', error?.message ?? error)
        })
      }
    }
  }

  /* ───────────── 对话在 DSH 主栏（插件规划/39d） ───────────── */

  get dockSessions() {
    if (this._dockSessions) return this._dockSessions
    const draftOf = (owner) => this.draftCache.get(owner)
    // The guide is read synchronously on each turn: keep every draft's latest copy in memory,
    // refreshed whenever the store writes (the conversation's own tools write too).
    this.desk.onChange = (s) => { this.weekState = s; this.prefs = s.prefs || {}; this.draftCache.clear(); for (const d of s.drafts || []) this.draftCache.set(d.id, d) }
    const folder = join(this.directory, 'conversations')
    const rulesReady = installDeskRules(folder).then(status => {
      if (status === 'custom') this.ctx.logger?.warn?.('creator-desk: preserved local AGENTS.md; bundled rules %s available in the owner session', rulesDigest)
    }).catch(error => this.ctx.logger?.warn?.('creator-desk: workspace rules installation failed (%s); owner prompt uses bundled rules', error.code))
    const stateReady = this.desk.load().then(state => {
      this.desk.onChange(state)
      for (const draft of state.drafts || []) this.delegations?.forEach(d => d.recover(draft))
    }).catch((error) => {
      this.ctx.logger?.warn?.('creator-desk: loading session ownership failed (%s)', error?.message ?? error)
    })
    this._dockSessions = new SessionHub(this.ctx, {
      ready: Promise.all([stateReady, rulesReady]),
      name: 'dsh-creator-desk',
      folder,
      spareFile: join(this.directory, 'spare-session.json'),
      workspace: '自媒体工作台',
      lookup: (sessionId) => this.desk.sessionOwner(sessionId),
      guide: (owner, agent) => {
        const d = draftOf(owner)
        if (!d || agent?.session?.header?.origin === 'subagent') return ''
        const research = this.radar?.guide(agent?.session?.id || agent?.id || '') || ''
        return deskRules + '\n宿主身份：自媒体工作台主会话。规则摘要 ' + rulesDigest + '\n' + deskGuide(d, this.prefs, d.kind === 'desk' && this.weekState ? thisWeek(this.weekState) : null) + '\n' + MAIN_COLUMN_NOTE + (research ? '\n\n' + research : '') + (d.earlier ? `\n\n# 这篇之前在插件面板里的对话（最近几句，供你接着做，不用复述）\n${d.earlier}` : '')
      },
      tools: () => [...this.deskTools(), ...this.publishTools(), createSkillNoteTool(defineTool), ...this.radarTools()],
    })
    // A spare conversation is made a little after DSH starts, off the busy start-up path.
    const t = setTimeout(() => { this._dockSessions?.warm().catch(() => {}) }, 20_000)
    t.unref?.()
    this.ctx.effect?.(() => () => clearTimeout(t))
    return this._dockSessions
  }

  /**
   * The DSH session of a draft, a breakdown or the desk assistant: made on first use, reused
   * after. Old panel conversations (made with agents.create) are DSH sessions too: the latest
   * one is kept, so its history shows in the main column.
   */
  async sessionFor(id, info = {}) {
    const d = await this.desk.draft(id)
    this.draftCache.set(id, d)
    info.draft = d
    // 页面条只翻画布，不换会话：一份工作台就是一段项目对话（稿子、拆解各用自己的）。
    const archived = new Set(this.ctx.workspaceRegistry?.archivedSessionIds || [])
    if (d.sessionId && !archived.has(d.sessionId)) {
      // 刚启动时 DSH 可能还没把会话读进来：多等两下，别把「暂时找不到」当成「没了」另开一段。
      for (let i = 0; i < 3; i++) {
        if (await this.dockSessions.exists(d.sessionId)) return d.sessionId
        await new Promise((r) => setTimeout(r, 400))
      }
    }
    // 当前那段真没了（在 DSH 里被删了）：先接着用这篇最近一段还在的，不自己另开新对话。
    for (const past of d.pastSessions || []) {
      if (past.movedTo || archived.has(past.sessionId) || !(await this.dockSessions.exists(past.sessionId))) continue
      const back = await this.desk.switchSession(id, past.sessionId)
      this.draftCache.set(id, back)
      info.draft = back
      this.dockSessions.owners.set(past.sessionId, id)
      return past.sessionId
    }
    const title = d.kind === 'desk' ? `自媒体工作台 · ${d.batchRun ? '样本选题' : '助理'}` : d.kind === 'study' ? `拆解 · ${d.title}` : `成稿 · ${d.title}`
    const sessionId = await this.dockSessions.take(id, title)
    info.created = true
    // The store is rewritten whole: save the link in the background (the hub already knows the
    // owner in memory, and the page learns it from the reply); the first turn waits for it.
    if (d.sessionId && archived.has(d.sessionId)) {
      // 保留被归档的会话记录，先存好接替会话再告诉客户端切换。
      info.draft = await this.desk.newSession(id, sessionId)
    } else {
      this.desk.setSession(id, sessionId).catch(() => {})
    }
    // A conversation from before 0.4 lived in the plugin panel (a subagent session DSH keeps apart):
    // its gist goes into the new session once, so the assistant knows what was already agreed.
    // Read in the background: the first turn waits for it (info.ready), opening the page does not.
    const old = (d.chats || []).find((c) => c.sessionId && c.sessionId !== sessionId && !archived.has(c.sessionId))
    // The first turn waits only for an old chat's gist; saving the link goes on in the background.
    info.ready = old ? this.carryGist(id, old.sessionId).catch(() => {}) : null
    // The opening line (op 'kickoff') comes a moment later and waits for the gist too.
    if (info.ready) (this.gists ??= new Map()).set(id, info.ready)
    return sessionId
  }

  async carryGist(id, oldSessionId) {
    const events = await this.readSessionEvents(oldSessionId).catch(() => null)
    const said = summarizeEvents(events || []).messages.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-12)
    if (!said.length) return
    const gist = said.map((m) => `${m.role === 'user' ? '用户' : '工作台'}：${String(m.text).replace(/\s+/g, ' ').slice(0, 280)}`).join('\n')
    // Read by the guide on every turn of the new session (not a message, so nothing is answered twice).
    await this.desk.update((s) => { const x = s.drafts.find((y) => y.id === id); if (x) x.earlier = gist.slice(0, 4000); return x })
  }

  /** Open: the page asks for the session of an object, then shows it in the main column. */
  async openSession(input) {
    // Skills are checked at most every 30 minutes, in the background; only a turn about to start waits.
    const skills = this.ensureSkills().catch(() => {})
    const id = String(input.id || '')
    const info = {}
    const sessionId = await this.sessionFor(id, info)
    // 老会话（旧版本建的、热更新前挂过工具的）也补上完全权限，不然一步一弹授权。
    if (!info.created) void this.dockSessions.ensure(sessionId)
    const d = info.draft
    // Skills are installed already except on a fresh machine: wait for the check a moment at most.
    const ready = Promise.all([Promise.race([skills, new Promise((r) => setTimeout(r, 1500))]), info.ready])
    // Which object the conversation is about: the page shows its header at once, without a re-read.
    // `fresh` rides along too: the client keeps it through adopt() instead of waiting for the next overview.
    const owner = d ? { id, kind: d.kind === 'study' ? 'study' : d.kind === 'desk' ? 'desk' : 'draft', title: d.title, ...(d.batchRun && {batchRun:true}), ...(d.freshSession === sessionId && { fresh: true }) } : null
    // For a silent conversation the client can retrieve the opening line and use the native composer.
    const kickoff = !input.message && Boolean(kickoffOf(d)) && (info.created || await this.isSilent(sessionId))
    if (input.message) {
      await ready
      await this.dockSessions.prompt(sessionId, String(input.message).slice(0, 4000), { parts: input.withReference ? await this.making.referenceParts(id, input.withReference === 'xiaohongshu' ? 'xiaohongshu' : 'douyin') : [] })
    }
    return { sessionId, owner, ...(kickoff ? { kickoff: true } : {}) }
  }

  /** The workbench starts each new conversation in the general desk. Older callers can still pass an object. */
  async newSession(input) {
    const d = input.id ? await this.desk.draft(String(input.id)) : await this.desk.assistant()
    const id = d.id
    const title = d.kind === 'desk'
      ? `自媒体工作台 · ${d.batchRun ? '样本选题' : '助理'}`
      : d.kind === 'study' ? `拆解 · ${d.title}` : `成稿 · ${d.title}`
    const hub = this.dockSessions
    const sessionId = hub.sparePending ? await hub.take(id, title) : await hub.create(id, title)
    await this.desk.newSession(id, sessionId)
    this.draftCache.set(id, await this.desk.draft(id))
    // 新开的这段还没说话：owner 当场带上 fresh，客户端不用等下一轮 overview 才把输入框摆出来。
    const owner = { id, kind: d.kind === 'study' ? 'study' : d.kind === 'desk' ? 'desk' : 'draft', title: d.title, ...(d.batchRun && { batchRun: true }), fresh: true }
    return { sessionId, owner }
  }

  /** 这个对象的全部对话：按真实进展排，标题取第一句用户的话。 */
  async pastSessions(input) {
    const d = await this.desk.draft(String(input.id || ''))
    const ids = [...(d.sessionId ? [{ sessionId: d.sessionId, current: true }] : []), ...(d.pastSessions || [])]
    const archived = new Set(this.ctx.workspaceRegistry?.archivedSessionIds || [])
    const out = []
    for (const item of ids) {
      const isArchived = archived.has(item.sessionId)
      if (item.movedTo && isArchived) continue
      let progress = await this.conversationProgress(item.sessionId)
      if (!progress) {
        if (!(await this.dockSessions.exists(item.sessionId))) continue
        // DSH may upgrade an older journal when it resolves the conversation.
        progress = await this.conversationProgress(item.sessionId)
      }
      const when = item.at ? new Date(item.at) : null
      // movedTo：这段对话已经转到某篇稿子上了，点它要开那篇稿子，不是在这篇里切。
      const moved = item.movedTo ? (await this.desk.draft(item.movedTo).catch(() => null)) : null
      const current = Boolean(item.current && !isArchived)
      out.push({ sessionId: item.sessionId, current, activityAt: progress?.activityAt || 0, ...(isArchived && { archived: true }),
        title: (current ? '当前 · ' : '') + (progress?.title || '还没说话'),
        ...(moved ? { movedTo: moved.id, movedTitle: moved.title } : {}),
        detail: [moved ? `已转到「${String(moved.title || '').slice(0, 14)}」` : '', when && !Number.isNaN(when.getTime()) ? `${when.getMonth() + 1}/${when.getDate()}` : '', `${progress?.turns || 0} 轮`].filter(Boolean).join(' · ') })
    }
    return { sessions: out.sort((a, b) => b.activityAt - a.activityAt) }
  }

  async setSessionArchived(input, archive) {
    const id = String(input.id || '')
    const sessionId = String(input.sessionId || '')
    await this.desk.draft(id)
    need(sessionId && this.desk.sessionOwner(sessionId) === id, 'NOT_OWNED', '这段对话不属于当前项目。')
    const registry = this.ctx.workspaceRegistry
    need(registry?.archiveSession && registry?.unarchiveSession, 'UNAVAILABLE', '当前 DSH 版本暂不支持会话归档。')
    try {
      if (archive) await registry.archiveSession(sessionId)
      else await registry.unarchiveSession(sessionId)
    } catch (error) {
      if (error?.name === 'WorkspaceActiveSessionError') throw fail('SESSION_RUNNING', '这段对话还有任务在运行，完成后可以归档。')
      throw error
    }
    return { sessionId, archived: archive }
  }

  /**
   * 助手在首页对话里开了一篇稿子：把这段对话交给它。
   *
   * 不交的话，用户刚说的话留在首页，新稿子另开一段空的——回头既找不到自己说的话，
   * 也接不上刚才那轮。只在首页那类对话里接管；稿子自己的对话不搬。
   */
  async adoptDraftSession(draftId, exec) {
    const sessionId = exec?.agent?.session?.id || ''
    if (draftId && sessionId && this.desk.sessionOwner(sessionId) === draftId) return { sessionId, draftId }
    if (!await this.claimDraftSession(draftId, sessionId)) return
    // 制作请求和文件在同一条消息时，按新稿的归属收存这一组附件。
    // 更早发的附件仍可从同一对话用附件 ID 明确选取。
    const message = latestUserMessage(exec.agent.session)
    if (message) await this.keepConversationOriginal(draftId, [message]).catch(() => {})
    return { sessionId, draftId }
  }

  async claimDraftSession(draftId, sessionId) {
    if (!draftId || !sessionId || !this.desk.sessionOwner(sessionId)
        || this.ctx.workspaceRegistry?.archivedSessionIds?.includes(sessionId)) return false
    const claimed = await this.desk.claimDraftSession(draftId, sessionId)
    if (!claimed) return false
    this.dockSessions.owners.set(sessionId, draftId)
    this.draftCache.delete(claimed.previousId)
    this.draftCache.set(draftId, claimed.draft)
    return true
  }

  keepConversationOriginal(draftId, messages) {
    return keepNativeOriginal({
      desk: this.desk, draftId, messages,
      resolve: async ({ type, attachment }) => {
        try {
          const store = this.ctx.get?.('attachments')
          const path = type === 'image' ? store?.imageHostPath?.(attachment) : store?.fileHostPath?.(attachment)
          if (path) return { path, name: attachment.name }
        } catch {}
        return resolveUserFile(attachment.attachmentId, { roots: [join(dirname(this.directory), 'attachments', 'v1')] })
      },
    })
  }

  /**
   * 选题箱点「写这篇」：开（或找到）那篇稿。
   *
   * 点卡片的那段对话如果是工作台的项目对话，就把这段对话交给新稿——选题是在它里面选的，
   * 写稿接着在同一条对话里说。已经绑着别的稿的对话不动：稿子用自己的对话，客户端会打开它。
   */
  async openDraftFor(input) {
    const draft = await this.desk.openDraft(input)
    const sessionId = String(input.sessionId || '')
    return { ...draft, claimed: await this.claimDraftSession(draft.id, sessionId) }
  }

  async openReferenceDraft(input) {
    const sessionId = String(input.sessionId || '')
    await this.desk.load()
    const from = this.desk.sessionOwner(sessionId)
    need(from && await this.dockSessions.exists(sessionId), 'BAD_SESSION', '请在自媒体工作台的当前对话里添加原素材。')
    const draft = await this.desk.openReferenceDraft(sessionId, input)
    this.dockSessions.owners.set(sessionId, draft.id)
    if (from !== draft.id) this.draftCache.delete(from)
    this.draftCache.set(draft.id, draft)
    return { draft, owner: { id: draft.id, kind: 'draft', title: draft.title } }
  }

  async switchSession(input) {
    const id = String(input.id || '')
    const sessionId = String(input.sessionId || '')
    need(!this.ctx.workspaceRegistry?.archivedSessionIds?.includes(sessionId), 'ARCHIVED', '请先在「已归档」中恢复这段对话。')
    const persistence = this.ctx.sessionPersistence
    const metadata = input.keep === true && persistence?.stat ? await persistence.stat(sessionId) : undefined
    const exists = input.keep === true && persistence?.stat ? metadata && metadata.header?.origin !== 'subagent' : await this.dockSessions.exists(sessionId)
    need(exists, 'SESSION_GONE', '这段对话打不开了，可能在 DSH 里被删掉了。')
    // keep：只是看以前的对话，不把它扶正成这一篇的当前会话。
    const d = await this.desk.switchSession(id, sessionId, { keep: input.keep === true })
    this.draftCache.set(id, d)
    this.dockSessions.owners.set(sessionId, id)
    return { sessionId, owner: { id, kind: d.kind === 'study' ? 'study' : d.kind === 'desk' ? 'desk' : 'draft', title: d.title, ...(d.batchRun && { batchRun: true }) } }
  }

  /**
   * The suggested opening line of a still-silent conversation, for the page to put in the input
   * box (the user edits it and sends it). Nothing is sent from here.
   */
  async kickoff(input) {
    const id = String(input.id || '')
    const sessionId = String(input.sessionId || '')
    if (this.dockSessions.ownerOf(sessionId) !== id) return { text: '' }
    if (!(await this.isSilent(sessionId))) return { text: '' }
    await Promise.all([this.gists?.get(id), this.dockSessions.settled(sessionId).catch(() => {}),
      Promise.race([this.ensureSkills().catch(() => {}), new Promise((r) => setTimeout(r, 1500))])])
    this.gists?.delete(id)
    return { text: kickoffOf(await this.desk.draft(id)) }
  }

  /* ───────────── panel conversation, one per draft (before 0.4: kept for old pages) ───────────── */

  async refreshLink(input) {
    // 换原帖链接（B）：只换同一个 workId；雷达带回另一篇时拒绝，旧链接原样保留。
    return refreshSourceLink({
      desk: this.desk,
      radar: hostApi('radar'),
      id: String(input.id || ''),
      url: String(input.url || ''),
      title: String(input.title || ''),
      force: input.force === true,
      pasted: input.pasted,
    })
  }

  get draftCache() { this._draftCache ??= new Map(); return this._draftCache }

  async disposeAll() {
    await Promise.all([...this.chats.keys()].map((id) => this.disposeChat(id).catch(() => {})))
  }

  async disposeChat(draftId) {
    const chat = this.chats.get(draftId)
    if (!chat) return
    this.chats.delete(draftId)
    try { chat.question?.reject(new Error('对话已关闭。')) } catch {}
    try { chat.agent?.cancel?.({ kind: 'disposed' }) } catch {}
    try { await chat.handle?.dispose() } catch {}
  }

  /**
   * The desk's skills for the composer's `/` menu: name, Chinese title and one-line hint.
   * Read-only — it never installs or reaches the network. Installed skills keep their
   * metadata in ~/.agents/skills; a missing directory just gives the name as the title.
   */
  /** 选题箱（并进爆款雷达）：选题来自工作台，研究、样本、对标来自雷达资料。 */
  async inbox(input = {}) {
    const state = await this.desk.load()
    const radar = this.radar
    let configured = true
    try {
      const hub = this.hub()
      const status = await hub?.status?.()
      const tikhub = status?.services?.tikhub
      configured = tikhub === undefined ? true : Boolean(tikhub)
    } catch {}
    return { state: await inboxState({ overview: { ideas: state.ideas, studies: state.drafts.filter((d) => d.kind === 'study') }, radar, studyId: String(input.studyId || ''), configured }).catch((error) => ({ topics: [], studies: [], samples: [], accounts: [], keywords: [], collect: null, error: error?.message || '选题箱没读出来。' })) }
  }

  async listSkills() {
    // 本插件自带的排前面，其次是用户自己装在 ~/.agents/skills 的 dshdesk-*（同名以插件为准，不重复列）。
    const own = (await readDeskSkills(DESK_SKILLS(), OWN_SKILLS)).map((item) => ({ ...item, source: 'plugin' }))
    const dir = skillsDirectory(process.env, homedir())
    const names = (await readdir(dir).catch(() => [])).filter((name) => name.startsWith('dshdesk-')).sort()
    const seen = new Set(own.map((item) => item.name))
    const user = (await readDeskSkills(names, dir)).filter((item) => !seen.has(item.name)).map((item) => ({ ...item, source: 'user' }))
    return { skills: [...own, ...user] }
  }

  /** 技能随插件包走，没有要装的了；留着这个名字，调用方不用改。 */
  async ensureSkills() {}

  /**
   * One-time move of the radar's old breakdowns and topic cards into the desk (插件规划/39c):
   * topic cards go to 选题箱, breakdowns become 拆解 with their four parts. Runs once per radar store.
   */
  async importLegacy() {
    const { host: radar, problem } = optionalHost('radar')
    if (problem) return { moved: false, reason: problem }
    if (typeof radar?.legacy !== 'function') return { moved: false, reason: '爆款雷达还没更新到 0.4.0。' }
    const state = await this.desk.load()
    if (state.legacyImportedAt) return { moved: false, already: true }
    const { analyses = [], topics = [] } = await radar.legacy()
    let cards = 0, studies = 0
    for (const card of topics) { try { const r = await this.desk.receiveTopic(card); if (!r.duplicate) cards += 1 } catch {} }
    for (const a of analyses) {
      const sample = a.samples?.[0]
      if (!sample || !a.breakdown) continue
      try {
        const st = await this.desk.openStudy(sample)
        if (!st.breakdown) { await this.desk.saveBreakdown(st.id, { ...a.breakdown, basis: a.basis || 'text', note: String(a.body || '').slice(0, 800) }); studies += 1 }
        await radar?.markBroken?.({ evidenceId: sample.evidenceId, deskId: st.id })
      } catch {}
    }
    await this.desk.update((s) => { s.legacyImportedAt = new Date().toISOString(); return s })
    return { moved: true, cards, studies }
  }

  /** Nobody has said anything in this session yet. */
  async isSilent(sessionId) {
    const events = await this.readSessionEvents(sessionId).catch(() => null)
    if (!events) return false
    return !hasPanelMessage(events)
  }

  async readSessionEvents(sessionId, signal) {
    const live = this.ctx.sessions?.get?.(sessionId)
    if (live?.snapshotEvents) return live.snapshotEvents()
    const persistence = this.ctx.sessionPersistence ?? this.ctx.get?.('sessionPersistence')
    if (!persistence) return null
    let handle
    try {
      handle = await persistence.open(sessionId, 'read', { signal })
      return (await handle.read(0, Number.MAX_SAFE_INTEGER, { signal }))?.events ?? []
    } catch { return null } finally { try { await handle?.close?.() } catch {} }
  }

  /* ───────────── production ───────────── */

  /** Pictures run in the background; the page watches draft.making. */
  async startMaking(input) {
    const draftId = String(input.draftId || '')
    const draft = await this.desk.draft(draftId)
    const sourceSessionId = this.desk.sessionOwner(input.sourceSessionId) === draftId ? input.sourceSessionId : ''
    const slots = (Array.isArray(input.slots) ? input.slots : [0]).map(Number).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 18)
    need(slots.length, 'BAD_SLOTS', '没有要生成的位置。')
    pictureGate(draft, input.platform, input.role, slots)
    const jobId = randomUUID()
    const versionKey = kindOf(draft, input.platform).key
    const version = draft.current[versionKey]
    await this.desk.setMaking(draftId, { role: input.role, platform: input.platform, slots, total: slots.length, done: 0, error: '' }, { jobId, claim: true })
    const record = sourceSessionId ? event => this.desk.update(state => {
      const current = state.drafts.find(item => item.id === draftId)
      if (!current) return
      current.pictureActivity ??= {}
      const run = current.pictureActivity[jobId] ??= { sessionId: sourceSessionId, stage: 'queued', total: slots.length, items: [] }
      if (event.slot === undefined) {
        run.stage = event.stage
        if (event.detail) run.error = activityText(event.detail)
      } else {
        if (run.stage === 'queued') run.stage = 'running'
        recordPictureActivity(run, event)
      }
    }).catch(error => this.ctx.logger?.warn?.('creator-desk: 配图进度记录失败 (%s)', error?.code || 'write')) : undefined
    if (record) this.pictureJobs.add(jobId)
    await record?.({ stage: 'queued' })
    ;(async () => {
      let done = 0
      const pictures = []
      try {
        for (const slot of slots) {
          pictures.push(...await makePictures({ desk: this.desk, hub: this.hub(), draftId, platform: input.platform, role: input.role,
            slots: [slot], note: String(input.note || '').slice(0, 200), sourceSessionId, onActivity: record }))
          done += 1
          await this.desk.setMaking(draftId, { role: input.role, platform: input.platform, slots, total: slots.length, done, error: '' }, { jobId })
        }
        await this.desk.setMaking(draftId, null, { jobId })
        await record?.({ stage: 'done' })
      } catch (e) {
        await this.desk.setMaking(draftId, { role: input.role, platform: input.platform, slots, total: slots.length, done, error: e?.message || '生图没有完成。' }, { jobId }).catch(() => {})
        await record?.({ stage: 'failed', detail: e?.message || '生图没有完成。' })
        return
      }
      if (!sourceSessionId || this.desk.sessionOwner(sourceSessionId) !== draftId ||
        this.ctx.workspaceRegistry?.archivedSessionIds?.includes(sourceSessionId)) return
      const current = await this.desk.draft(draftId)
      if (kindOf(current, input.platform).key !== versionKey || current.current[versionKey] !== version) return
      const sample = input.role === 'page' && slots.length === 1 && slots[0] === 0 && current.looks?.[input.platform]?.confirmed !== true
      const card = { title: sample ? '封面样张已做好' : '配图已做好', summary: sample ? '在对话里查看样张。' : `已回到这一篇，共 ${done} 张。`,
        by: '生图工作台', thumbs: pictures.slice(0, 4).map(item => item.path) }
      const next = sample ? '如果用户要完成整套图文且尚未确认画风，本轮调用 ask_user_question 问「这套画风可以吗？」。用户确认后再生成其余配图。若只要一张封面，交付样张即可。' :
        '告知用户可在成稿区查看。还有属于原请求且无需新授权的工作就继续；需要取舍时在原对话提问。'
      await this.dockSessions.prompt(sourceSessionId, `${card.title}。${next}\n工作台回执 ${JSON.stringify({ card })}`,
        { requestId: `${noticePrefix}video:${jobId}` })
    })().catch(error => this.ctx.logger?.warn?.('creator-desk: 配图回执未送达 (%s)', error?.message ?? error))
      .finally(() => this.pictureJobs.delete(jobId))
    return { started: true, total: slots.length, jobId }
  }

  async exportPackage(input, signal) {
    // draftView carries the same picture count the copy, picture jobs and preview use (per-draft
    // override or the platform default), so the package exports exactly those pages.
    const draft = await this.desk.draftView(String(input.draftId || ''))
    const platform = PLATFORMS[input.platform] ? input.platform : draft.platform
    const { key } = kindOf(draft, platform)
    const v = draft.versions[key]?.[draft.current[key]]
    const version = v ? versionMark(v) : ''
    const pkg = platform === 'wechat' ? wechatPackage(draft) : platformPackage(draft, platform)
    const previous = (draft.packages || []).find((p) => p.platform === platform && packageKey(p) === key)
    const view = await this.publisher.prepare({ ...pkg, ...(previous?.id ? { packageId: previous.id } : {}) }, localAccess(join(this.directory, 'media'), signal))
    const state = packageState(await this.desk.draft(draft.id), platform)
    const files = view.files.length + (pkg.media || []).length
    await this.desk.notePackage(draft.id, { id: view.id, platform, key, version, directory: view.directory, status: view.status, files, missing: state.missing })
    return { ...view, missing: state.missing, files }
  }

  async wechatStatus(signal) {
    const hub = this.hub()
    if (!hub?.getPublishingCapabilities) return { ready: false, reason: '需要「接口与密钥」0.7.2 以上，才能存公众号草稿。现在可以导出发布包手动粘贴。' }
    try {
      const cap = await hub.getPublishingCapabilities({ platform: 'wechat', signal })
      const account = cap?.accounts?.[0]
      if (!cap?.configured || !account) return { ready: false, reason: '还没有配置公众号。在「设置 → 接口与密钥 → 发布」里填 App ID 和 App Secret。', configure: true }
      return { ready: Boolean(cap.draft), account: { id: account.id, label: account.label || account.id }, reason: cap.draft ? '' : '这个公众号暂时不能存草稿，请检查权限。' }
    } catch (e) { return { ready: false, reason: e?.message || '读不到公众号状态。' } }
  }

  /** Prepare the exact version, then submit after the page's confirmation of that version. */
  async wechatDraft(input, signal) {
    const draft = await this.desk.draft(String(input.draftId || ''))
    const status = await this.wechatStatus(signal)
    need(status.ready, 'WECHAT_NOT_READY', status.reason)
    const view = await this.exportPackage({ draftId: draft.id, platform: 'wechat' }, signal)
    need(input.revision === view.revision || input.confirm === true, 'CONFIRM', '请先在预览里确认这个版本。')
    const access = { ...localAccess(join(this.directory, 'media'), signal), pageConfirmed: view.revision }
    let out
    try { out = await this.publisher.draft(view.id, view.revision, status.account.id, access) }
    catch (e) { await this.desk.noteWechat(draft.id, { status: 'failed', message: e.message }); throw e }
    await this.desk.noteWechat(draft.id, { status: out.status, draftId: out.receipt?.draftId || '', url: out.receipt?.url || '', message: out.error?.message || '' })
    return { status: out.status, message: out.status === 'draft' ? '已存到公众号草稿箱，还没有群发。' : out.error?.message || out.next, revision: view.revision }
  }

  /**
   * The video workbench made a film for this draft: copy the newest one in, so
   * the Douyin phone plays it and the package carries it. Asked by the page
   * while a video job is open; does nothing until a film exists.
   */
  async collectFilm(draftId) { return collectFilm(this.desk, draftId) }

  /* ───────────── page requests ───────────── */

  async request(input, signal) {
    try {
      need(this.ctx?.invocation?.peer?.principal?.kind === 'owner', 'OWNER_REQUIRED', '只有本机所有者可以打开自媒体工作台。')
      const d = this.desk
      const referencePlatform = () => {
        const platform = input.platform || 'douyin'
        need(Object.hasOwn(PLATFORMS, platform), 'BAD_PLATFORM', '找不到这个稿件版本。')
        return platform
      }
      switch (input?.op) {
        // workspaceId: the desk's folder in DSH, left out of 工作区 by the client (sidebar-mask.js).
        // The desk page opened: have a spare conversation ready for 写这篇.
        case 'warm': this.dockSessions.warm().catch(() => {}); return { ok: true }
        case 'kickoff': return await this.kickoff(input)
        case 'skills': return await this.listSkills()
        case 'inbox': return await this.inbox(input)
        case 'overview': {
          if (input.history === 'activity') {
            const sid = String(input.sessionId || '')
            if (!sid) return {progress:null}
            if (!d.sessionOwner(sid)) await d.load()
            return {progress:d.sessionOwner(sid) ? await this.conversationProgress(sid) : null}
          }
          const surface = input.history === 'index' ? 'history' : input.surface === 'stage' && !input.progress ? 'stage' : undefined
          const overview = await d.overview(surface)
          for (const sid of this.ctx.workspaceRegistry?.archivedSessionIds || []) {
            if (overview.sessions[sid]) overview.sessions[sid].archived = true
          }
          if (input.progress && surface !== 'history') overview.conversations = await conversationRows(overview, this.conversationProgress)
          return { ...overview, workspaceId: await this.dockSessions.knownWorkspaceId() }
        }
        case 'receipt-tool-names': {
          const sessionId = String(input.sessionId || '')
          if (!await d.readSessionOwner(sessionId)) return { names: [] }
          const result = await this.ctx.sessionController.resolveAgent(sessionId)
          return { names: result?.agent ? this.ctx.tools.definitions(result.agent).map(tool => tool.name) : [] }
        }
        case 'status': {
          let services = {}
          try { services = (await this.hub()?.status?.())?.services || {} } catch {}
          return { wechat: Boolean(services.wechat), tikhub: Boolean(services.tikhub), hub: Boolean(this.hub()) }
        }
        case 'idea-add': return await d.addIdea(input)
        case 'idea-remove': return await d.removeIdea(String(input.id || ''))
        case 'topic-receive': return await d.receiveTopic(input.card)
        case 'topic-find': return await d.findTopic(String(input.radarId || ''))
        case 'draft-open': return await this.openDraftFor(input)
        case 'draft-restart': return await d.restartDraft(String(input.id || ''), input)
        case 'week': return await d.load(thisWeek)
        case 'films-recover': return await this.recoverFilms({ force: input.force === true })
        case 'week-open': {
          // 打开工作台的项目对话，用户没开口前不往会话里发话。
          // Two windows can click the sidebar before the new session link is written: share one opening.
          this.weekHome ??= onceOpen(() => openHome({
            desk: d,
            dockSessions: this.dockSessions,
            openSession: (input) => this.openSession(input),
            recoverFilms: () => this.recoverFilms(),
          }))
          return await this.weekHome()
        }
        case 'assistant': return await d.assistant()
        case 'study-open': return await d.openStudy(input.sample || {})
        case 'study-topics': return await d.batchFor(input.samples || [], String(input.note || ''))
        case 'legacy-import': return await this.importLegacy()
        case 'draft': {
          if (input.monitorOnly === true) return await d.draftMonitor(String(input.id || ''), input.platform)
          const draft = await d.draftView(String(input.id || ''))
          this.delegations?.forEach(d => d.recover(draft))
          void this.presentedFilms?.observe(draft)
          const analysis = this.making.referenceState({ draftId: draft.id, platform: draft.platform })
          const platform = Object.hasOwn(PLATFORMS, input.platform) ? input.platform : draft.platform
          const view = input.previewOnly === true || input.previewAudio === true ? await professionalView(draft,platform,this.making,this.ctx.logger) : draft
          let preview = view !== draft || input.previewOnly === true ? finalPreview(view,platform,fileRoute) : undefined
          if (view !== draft) {
            const groups = preview?.collaboration || []
            const index = groups.findIndex(row => row.key === 'video:0')
            const filmRow = filmHistoryRow(draft,platform,fileRoute,groups[index])
            if (filmRow) {
              preview ||= {form:'video'}
              if (index < 0) groups.push(filmRow)
              else groups[index] = filmRow
              preview.collaboration = groups
            }
            try {
              const rows = await nativeDraftTaskRows(this.ctx, draft, platform)
              if (rows.length) {
                preview ||= {form:kindOf(draft, platform).form}
                preview.collaboration = [...(preview.collaboration || []), ...rows]
              }
            } catch (error) { this.ctx.logger?.warn?.('creator-desk: 原稿子任务状态暂不可用 (%s)', error.code || error.name) }
          }
          if (view.analysisStatusUnavailable) {
            preview ||= {form:kindOf(view,platform).form}
            preview.analysisStatusUnavailable = true
            const groups = preview.collaboration ||= []
            let row = groups.find(row=>row.key==='analysis:0')
            if (!row) { row = {key:'analysis:0',label:'逐镜方案',agent:'视频工作台',tasks:[]}; groups.push(row) }
            row.production = '视频项目暂时打不开。'
          }
          if (view !== draft) {
            draft.previewAnalysisCurrent = view.previewAnalysisCurrent
            draft.previewStems = view.previewStems
            if (input.previewOnly !== true) Object.assign(draft,{preview,previewPlatform:platform})
          }
          if (input.previewOnly === true) {
            return {
              id: draft.id, platform: draft.platform, previewPlatform: platform, preview,
              monitor: { project: polledFilmJob(draft, platform)?.project },
              reviewMediaId: draft.remake?.[platform]?.production?.stage === 'review' ? filmOf(draft, platform)?.mediaId : undefined,
              ...(analysis && !analysis.error && { referenceAnalysis: analysis }),
            }
          }
          return analysis && !analysis.error ? { ...draft, referenceAnalysis: analysis } : draft
        }
        case 'remake-tracks': return await this.making.remakeTracks(input)
        case 'video-tracks': return await this.making.videoTracks(input)
        case 'draft-mode': return await d.setMode(String(input.id || ''), input.mode)
        case 'draft-step': return await d.step(String(input.id || ''), input.platform, input.delta === 1 ? 1 : -1, { form: input.form, expected: input.expected })
        case 'draft-remove': return await d.removeDraft(String(input.id || ''))
        case 'draft-similarity': return await d.similarity(String(input.id || ''), (await this.making.origin(String(input.id || '')).catch(() => null))?.text || '')
        case 'schedule': return await d.schedule(input)
        case 'unschedule': return await d.unschedule(String(input.id || ''))
        case 'published': return await d.markPublished(String(input.id || ''))
        case 'work-save': return await d.saveWork(input)
        case 'rule-adopt': return await d.adoptRule(String(input.id || ''), input.adopted !== false)
        case 'media': {
          const m = await d.mediaBytes(String(input.draftId || ''), String(input.id || ''))
          return { id: m.id, mime: m.mime, url: m.mime.startsWith('image/') ? `data:${m.mime};base64,${m.data.toString('base64')}` : '', path: m.path }
        }
        case 'media-chunk': return await d.mediaChunk(String(input.draftId || ''), String(input.id || ''), Number(input.offset) || 0)
        case 'video-check': return await collectFilm(this.desk, String(input.draftId || ''), hostApi('video'), input.platform == null || input.platform === 'xiaohongshu' ? input.platform : 'douyin')
        case 'film-seen': {
          const id = String(input.id || '')
          if (input.mediaId && await d.readSessionOwner(input.sessionId) !== id) return { seen: false }
          return await d.filmSeen(id, input.platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin', input.mediaId)
        }
        case 'video-playback': return await this.making.videoPlayback(input)
        case 'draft-stems': return await this.making.stems(await d.draft(String(input.draftId || '')), input.platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin')
        case 'draft-kind': return await d.setKind(String(input.id || ''), input.platform, { form: input.form, way: input.way })
        case 'draft-final': return await d.setFinal(String(input.id || ''), input.platform, input.final !== false)
        case 'draft-edit': return await this.making.edit(input)
        case 'draft-title': return await d.renameEmptyDraft(String(input.id || ''), input.title, input.expected)
        case 'draft-look': return await d.setLook(String(input.id || ''), input.platform, input.look || {})
        case 'link-refresh': return await this.refreshLink(input)
        case 'link-swap': return await d.swapLink(String(input.id || ''), { from: input.from, to: input.to, note: '贴的分享链接' })
        case 'draft-pictures': return await d.setPictures(String(input.id || ''), input.platform, Number(input.count), { asDefault: input.asDefault === true })
        case 'draft-plan': return await d.savePlan(String(input.id || ''), input.platform, input.plan || {}, { final: input.final === true, requireAnalysis: this.making.remakeProduction.supported })
        case 'styles': return await this.making.styles()
        case 'animation-styles': return await this.making.animationStyles()
        case 'style-thumb': return await this.making.thumb({ id: input.id })
        case 'make-ready': return await this.making.ready()
        case 'take-upload': return await this.making.takeUpload(input)
        case 'talk-start': return await this.making.startTalk(input)
        case 'hypit-start': return await this.making.startHypit(input)
        case 'shot-picture': return await this.making.shotPicture(input)
        case 'remake-start': return await this.making.startRemake(input)
        case 'remake-state': return await this.making.remakeState(input)
        case 'remake-progress': {
          const { draftId, sessionId, jobId, preparationId } = input
          if (!draftId || await d.readSessionOwner(sessionId) !== draftId ||
            !(preparationId ? /^[a-f0-9-]{36}$/u.test(preparationId) : /^[a-f0-9]{64}$/u.test(jobId))) return {}
          return await this.making.remakeProgress({ draftId, platform: referencePlatform(), jobId, sessionId,
            build: input.build === true, preparationId, review: input.review === true })
        }
        case 'picture-progress': {
          const { draftId, sessionId, jobId } = input
          if (!draftId || await d.readSessionOwner(sessionId) !== draftId || !/^[a-f0-9-]{36}$/u.test(jobId)) return null
          const activity = (await d.draft(draftId)).pictureActivity?.[jobId]
          if (activity?.sessionId !== sessionId) return null
          const { stage, total, items, error } = activity
          if (['queued', 'running'].includes(stage) && !this.pictureJobs.has(jobId)) {
            return { stage: 'stopped', total, items, error: '这次配图回填已中断。可以在生图工作台核对已完成的图片。' }
          }
          return { stage, total, items, error }
        }
        case 'voice-progress': {
          const { sessionId, jobId } = input
          if (typeof jobId !== 'string' || !await d.readSessionOwner(sessionId)) return null
          return await hostApi('voice')?.voiceProgress?.({ sessionId, jobId }) ?? null
        }
        case 'remake-production': return await this.making.productionAction(input)
        case 'job-state': return await this.making.jobState(input)
        case 'reference-draft': return await this.openReferenceDraft(input)
        // An older client may still send its old link action. Save the URL and guide it to upload.
        case 'reference-obtain':
        case 'reference-upload-ask': return await this.making.registerOriginalLink({ ...input, draftId: String(input.draftId || ''), platform: referencePlatform() })
        case 'reference-state': {
          const d = await this.desk.draft(String(input.draftId || ''))
          const platform = referencePlatform()
          const ref = d.refs?.[platform]
          return { job: this.making.referenceState(input), ref: ref ? { ...ref, shots: ref.shots.map(({ path, ...s }) => s) } : null }
        }
        case 'reference-frame': {
          const data = await d.referenceFrame(String(input.draftId || ''), referencePlatform(), Number(input.index) || 0)
          return { url: `data:${sniffMedia(data) || 'image/jpeg'};base64,${data.toString('base64')}` }
        }
        case 'reference-images': return await this.making.referenceImages({ ...input, draftId: String(input.draftId || ''), platform: referencePlatform() })
        case 'reference-clear': return await d.clearReference(String(input.draftId || ''), referencePlatform())
        case 'origin-attach': return await d.attachReference(String(input.draftId || ''), referencePlatform(), {
          file: input.file, role: input.role === 'film' ? 'film' : input.role === 'audio' ? 'audio' : 'video', name: input.name, seconds: input.seconds,
        })
        case 'media-upload': {
          const data = Buffer.from(String(input.data || '').replace(/^data:[^,]*,/, ''), 'base64')
          return await d.addMedia(String(input.draftId || ''), { role: input.role, platform: input.platform, slot: input.slot, data, source: '上传' })
        }
        case 'media-remove': return await d.removeMedia(String(input.draftId || ''), String(input.id || ''))
        case 'make': return await this.startMaking(input)
        case 'export': return await this.exportPackage(input, signal)
        case 'reveal': return await reveal(String(input.path || ''), join(this.directory))
        case 'wechat-status': return await this.wechatStatus(signal)
        case 'wechat-draft': return await this.wechatDraft(input, signal)
        case 'video-sent': return await d.noteVideo(String(input.draftId || ''), input)
        case 'wechat-theme': return await d.setTheme(String(input.draftId || ''), String(input.theme || ''))
        case 'pending-clear': return await d.setPending(String(input.draftId || ''), null)
        case 'session-open': return await this.openSession(input)
        case 'session-new': return await this.newSession(input)
        case 'session-past': return await this.pastSessions(input)
        case 'session-switch': return await this.switchSession(input)
        case 'session-archive': return await this.setSessionArchived(input, true)
        case 'session-restore': return await this.setSessionArchived(input, false)
        case 'upload-ask-clear': return await this.desk.update((s) => {
          const x = s.drafts.find((y) => y.id === String(input.id || ''))
          if (x?.uploadAsk && (!input.at || input.at === x.uploadAsk.at)) delete x.uploadAsk
          return { ok: true }
        })
        default: throw fail('BAD_OP', '无法识别这项操作。')
      }
    } catch (e) {
      return { error: publicError(e) }
    }
  }
}
export { PLATFORMS, TOOL_NAMES }
Remote(CreatorDesk.prototype.request, {
  name: 'request',
  private: false,
  static: false,
  addInitializer(init) { markRequest = init },
})
