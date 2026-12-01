import {cardText,outcomeGuide,isRead} from './shell/card-policy.js'
/**
 * 技能优先（插件规划/对话驱动重构/开发契约.md）：复刻原片的小功能，每个是一个对话工具，
 * 在任何对话里都能用（普通对话、自媒体工作台、声音工作台）。
 *
 *   video_remake   原片 + 素材 → Hypit 写 1:1 方案 → 还差什么
 *   video_assets   画面、旁白、伴奏按角色放进项目（文件按本机路径给，不用重新上传）
 *   video_remake(op=shot)  只改一镜
 *   video_build    报价、确认后在后台制作、查进度、采用
 *
 * A remake belongs to a draft of the media desk (自媒体工作台): the desk keeps the plan, the
 * original and the assets, while this workbench owns check → quote → build → accept. These tools reach draft data through
 * its host-side interface `globalThis.__dshMediaDeskHost`, so the desk's page and the video
 * workbench show one and the same project. Nothing here builds without a confirmed quote.
 */
import { planCardCopy, quoteDetails, quoteReport, videoCard, videoDecision } from './video-card.js'
import { MEDIA_DESK_ENTRY, MEDIA_DESK_MIN_VERSION } from './media-desk.js'
import { animationStyles } from './animation-styles.js'
import { assertAnalysisIntent } from './object-jobs.js'
import { stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'

export const VIDEO_TOOL_NAMES = ['video_remake', 'video_assets', 'video_build']
export const VIDEO_SKILLS = ['dshdesk-video-remake', 'dshdesk-video-assets', 'dshdesk-video-shot', 'dshdesk-video-build']

const out = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value ?? '') }] }
const str = (description, required = false) => ({ type: 'string', description, ...(required ? { required: true } : {}) })
const fail = (code, message) => Object.assign(new Error(message), { code })
const need = (ok, code, message) => { if (!ok) throw fail(code, message) }
const SOURCES = { code: '文字画面（代码绘制，免费）', image: 'AI 生成图片', video: 'AI 生成视频', upload: '你的素材' }
const PLATFORM_NAMES = ['douyin', 'xiaohongshu']
const platformLabel = (name) => name === 'xiaohongshu' ? '小红书' : '抖音'

/** 调用的平台：写了就必须是工作台认识的写法；省略时跟着稿子走，不再悄悄当成抖音。 */
function platformOf(value, draft) {
  if (value !== undefined && value !== null && value !== '') {
    need(PLATFORM_NAMES.includes(value), 'BAD_PLATFORM', `平台只能是抖音（douyin）或小红书（xiaohongshu），收到的是「${String(value).slice(0, 20)}」。`)
    return value
  }
  if (draft) {
    const remakes = PLATFORM_NAMES.filter(name => draft.remake?.[name])
    const primary = PLATFORM_NAMES.includes(draft.platform) ? draft.platform : ''
    if (primary && (!remakes.length || remakes.includes(primary))) return primary
    if (remakes.length) return remakes[0]
    if (primary) return primary
  }
  return 'douyin'
}

async function localFile(file, what) {
  need(typeof file === 'string' && isAbsolute(file), 'BAD_PATH', `${what}要给本机文件的完整路径。用户发到对话里的文件，用它在本机的路径。`)
  const info = await stat(file).catch(() => null)
  need(info?.isFile(), 'NOT_FOUND', `找不到${what}：${file}`)
  return info
}

/** What is still missing before a remake can be made: shots without their upload, narration, backing track. */
export function gapsOf(draft, platform) {
  const plan = draft?.plans?.[platform]
  if (!plan) return []
  const have = new Set((draft.media || []).filter((m) => m.role === 'asset' && m.platform === platform).map((m) => m.slot))
  const audio = draft.remake?.[platform]?.audio || {}
  const gaps = plan.shots.map((s, i) => (s.source === 'upload' && !have.has(i) ? { kind: 'shot', shot: i + 1, what: s.asset || s.mine || '这一镜的画面', options: ['发一张图或一段视频', ...(spareOf(draft, platform).length ? ['用一个备用素材'] : []), '生成画面', '用文字画面'], candidates: shotCandidates(draft, platform, i + 1) } : null)).filter(Boolean)
  if ((!audio.narration || audio.narration.stale) && !audio.noNarration) gaps.push({ kind: 'narration', what: '旁白', options: ['用声音工作台按台词配音', '上传自己录的音频', '不要旁白'] })
  if (!audio.bgm && !audio.noBgm) gaps.push({ kind: 'bgm', what: '伴奏', options: ['发布时在平台里选同款音乐', '上传有授权的音乐'] })
  return gaps
}

export function remakeDecision(draft, platform) {
  const plan = draft.plans?.[platform]
  if (!plan?.shots?.length) return null
  const gap = gapsOf(draft, platform)[0]
  if (gap?.kind === 'shot') {
    return videoDecision(`video-shot-${gap.shot}`, `第 ${gap.shot} 镜用什么画面？`, [
      { label: 'AI 生成这一镜', description: `登记为待生成，明确报价后才制作${gap.candidates?.original ? ` · 图：${gap.candidates.original}` : ''}` },
      { label: '我发一段', description: '在当前对话拖入自己的图片或视频' },
      ...(gap.candidates?.spares?.length ? [{ label: '用备用素材', description: `使用已上传的候选 · 图：${gap.candidates.spares[0].path}` }] : []),
      { label: '先空着', description: '保留缺口，继续检查其他镜头' },
    ], gap.what)
  }
  if (gap?.kind === 'narration') return videoDecision('video-narration', '旁白怎么处理？', [
    { label: '用声音工作台配音', description: '按当前台词准备，确认音色和报价后生成' },
    { label: '我上传录音', description: '在当前对话发自己的音频' },
    { label: '不要旁白', description: '保留画面与字幕' },
  ])
  if (gap?.kind === 'bgm') return videoDecision('video-bgm', '伴奏怎么处理？', [
    { label: '上传授权伴奏', description: '在当前对话发可以使用的音乐' },
    { label: '成片不加伴奏', description: '需要时可在发布平台另选音乐' },
  ])
  return plan.final ? null : videoDecision('video-plan', '这版逐镜方案可以定稿吗？', [
    { label: '按这版继续', description: '保存方案，接着检查并报价' },
    { label: '我想改一镜', description: '在当前对话指出镜头和修改内容' },
  ])
}

const spareOf = (draft, platform) => (draft?.media || []).filter((m) => m.role === 'spare' && m.platform === platform).sort((x, y) => x.slot - y.slot)

/** 5a 第 6 项：缺镜时能看着选的候选图（原片这一镜的截图、已有的备用素材），技能把路径写进提问卡选项说明。 */
export function shotCandidates(draft, platform, shot) {
  const plan = draft?.plans?.[platform]
  const s = plan?.shots?.[shot - 1]
  if (!s) return {}
  const ref = draft.refs?.[platform]?.shots?.[Number.isInteger(s.ref) ? s.ref : shot - 1]
  const spares = spareOf(draft, platform).filter(m => /^image\//iu.test(m.mime || '') && m.path).slice(0, 3).map(m => ({ label: m.label || '备用素材 ' + (m.slot + 1), path: m.path }))
  return { ...(ref?.path ? { original: ref.path } : {}), ...(spares.length ? { spares } : {}) }
}

/** 竖屏讲解动画画风候选（含竖屏样图路径），给用户看图选画风。 */
export function artStyleCandidates(api, limit = Infinity) {
  const styles = typeof api?.animationStyles === 'function'
    ? api.animationStyles()?.styles || []
    : animationStyles().styles
  return styles.slice(0, limit).map(style => ({
    id: style.id,
    name: style.name,
    category: style.category || '',
    summary: String(style.summary || '').slice(0, 80),
    suitableFor: style.suitableFor || '',
    size: style.size || '1080×1920',
    source: style.source || 'bundled',
    ...(style.preview ? { preview: style.preview } : {}),
    ...(style.previews?.length ? { previews: style.previews } : {}),
  }))
}

function shotsView(draft, platform) {
  const plan = draft?.plans?.[platform]
  if (!plan) return []
  const have = new Set((draft.media || []).filter((m) => m.role === 'asset' && m.platform === platform).map((m) => m.slot))
  return plan.shots.map((s, i) => ({ shot: i + 1, time: s.time || '', theirs: s.theirs || '', mine: s.mine || '', line: s.line || '', source: s.source, from: SOURCES[s.source] || s.source, ...(s.source === 'upload' ? { asset: s.asset || '', ready: have.has(i) } : {}), ...(s.prompt ? { prompt: s.prompt } : {}) }))
}

async function stateOf(host, draft, platform) {
  const st = await host.remake.state({ draftId: draft.id, platform })
  const fresh = await host.draft(draft.id)
  const r = st.remake
  return { fresh, running: Boolean(r?.running), analysis: r?.analysis || null, production: r?.production || { stage: 'idle' }, project: r?.project || fresh.remake?.[platform]?.project || '', error: r?.error || r?.analysis?.error || '',
    last: r?.last || '', steps: r?.steps || [], question: r?.question || null, unreachable: Boolean(r?.unreachable) }
}

function preparationPaused(st, quoteOnly) {
  const retry = st.production.resumable && !st.running && !st.question
  const summary = st.question ? '视频工作台在等待制作条件，当前还没有报价。' : '制作文件没有完整写回，当前还没有报价。'
  if (quoteOnly) return { summary, next: quoteReport }
  return { summary, decision: videoDecision('video-preparation', '现在怎么继续这版？', [
    ...(retry ? [{ label: '继续本地准备', description: '在原项目补齐制作文件，暂不提交制作' }] : []),
    { label: '调整方案', description: '在当前对话修改镜头或改用本地素材' },
    { label: '先暂停', description: '保留现有方案和素材' },
  ], summary), next: '在当前对话使用 ask_user_question 展示 decision。只有用户选「继续本地准备」时，才调用 video_remake(op="followup", confirmed=true)。' }
}

function unavailableQuoteDecision(st, platform, summary) {
  const plan = st.fresh.plans?.[platform]
  const needGeneration = plan?.shots?.some(shot => ['image', 'video'].includes(shot.source))
  if (!needGeneration) return null
  return videoDecision('video-unpriced', '这版暂时无法报价，怎么继续？', [
    ...(spareOf(st.fresh, platform).length ? [{ label: '用已有素材', description: '核对备用素材能替换哪些待生成镜头' }] : []),
    { label: '改用文字画面', description: '把适合的待生成镜头改成可本地制作的文字画面' },
    { label: '保留方案', description: '等报价可用再继续' },
  ], summary)
}

function quoteMaterials(draft, platform) {
  const shots = draft.plans?.[platform]?.shots || []
  const counts = Object.fromEntries(Object.keys(SOURCES).map(source => [source, shots.filter(shot => shot.source === source).length]))
  const audio = draft.remake?.[platform]?.audio || {}
  return [counts.upload && `自有素材 ${counts.upload} 镜`, counts.code && `文字画面 ${counts.code} 镜`,
    counts.image && `生图 ${counts.image} 镜`, counts.video && `生成视频 ${counts.video} 镜`,
    audio.narration && !audio.narration.stale && '已配旁白', audio.bgm && '已有伴奏'].filter(Boolean).join(' · ')
}

async function checkAndPrice(host, st, platform, preparationId, quoteOnly) {
  const draftId = st.fresh.id
  const action = async name => {
    await host.remake.action({ draftId, platform, action: name, ...(preparationId && { preparationId }) })
    st = await stateOf(host, st.fresh, platform)
  }
  if (['prepared', 'review', 'accepted'].includes(st.production.stage) || (st.production.stage === 'quoted' && !preparationId) || (st.production.stage === 'failed' && st.production.run)) await action('check')
  need(st.production.check?.ok !== false, 'CHECK_FAILED', '检查没通过：' + (st.production.check?.summary || st.production.error || '请看视频工作台里的输出。'))
  if (st.production.stage === 'checked') await action('quote')
  const q = st.production.quote
  need(q, 'NO_QUOTE', st.production.error || '还没拿到报价，稍后再试。')
  const summary = cardText(q.summary || '', { draftId, project: st.project })
  const decision = q.ready || quoteOnly ? null : unavailableQuoteDecision(st, platform, summary)
  return { ok: true, draftId, platform, stage: st.production.stage, quoteId: q.id, canBuild: q.ready === true, needsPayment: q.requiresPayment === true, summary, materials: quoteMaterials(st.fresh, platform), items: (q.requests || []).map((r) => ({ label: r.label || r.capability || '', count: r.count ?? 0, rate: String(r.rate || '').slice(0, 400), ...(r.error ? { error: r.error } : {}) })), requests: q.requestCount ?? null, free: q.freeCount ?? null,
    ...(decision && { decision }), next: quoteOnly ? quoteReport : q.ready ? '用户确认后才可以制作。' : decision ? '在当前对话用 ask_user_question 按 decision 询问。没有有效报价，不制作。' : '告诉用户报价尚不可用的具体原因。', show: { kind: 'draft', id: draftId, part: 'remake' } }
}

/** Continue the exact preparation that the originating chat requested. This never submits a build. */
export async function quoteContinuation({ draftId, platform, preparationId, quoteOnly }, host, progress = {}) {
  try {
    const draft = await host.draft(draftId)
    const st = await stateOf(host, draft, platform)
    if (st.production.requestId !== preparationId || ['idle', 'building', 'review', 'accepted'].includes(st.production.stage)) {
      return { title: '报价已过期', summary: '', silent: true }
    }
    if (st.production.stage === 'preparing') {
      if (st.unreachable) {
        progress.unavailableChecks = (progress.unavailableChecks || 0) + 1
        return progress.unavailableChecks < 3 ? null : { failed: true, title: '暂时无法读取制作进度', summary: '报价还未就绪，可以在视频工作台项目恢复后重新查报价。' }
      }
      if (progress.unavailableChecks) delete progress.unavailableChecks
      if (st.question || st.production.resumable) return { title: quoteOnly ? '制作报价暂不可用' : '制作准备待决定', stage: 'preparing', ...preparationPaused(st, quoteOnly) }
      return null
    }
    const result = videoCard('video_build', { op: 'quote', quoteOnly }, await checkAndPrice(host, st, platform, preparationId, quoteOnly))
    return { title: result.canBuild ? '制作报价已就绪' : '制作报价暂不可用', stage: result.stage, summary: result.summary || '当前无法确认制作报价。',
      decision: result.decision, next: result.next, ...(quoteOnly && { breakdown: quoteDetails(result) }), ...(!quoteOnly && result.canBuild && { quoteId: result.quoteId }) }
  } catch (error) {
    if (error.code === 'BUSY' || error.code === 'STATUS_UNAVAILABLE') return null
    if (error.code === 'REMAKE_CHANGED' || error.code === 'BAD_STAGE') return { title: '报价已过期', summary: '', silent: true }
    return { failed: true, title: '制作报价暂不可用', summary: error.message || '当前无法确认制作报价。' }
  }
}

/**
 * @param defineTool  DSH's tool factory
 * @param desk        () => globalThis.__dshMediaDeskHost (the media desk's host-side interface), or undefined
 */
export function createVideoTools({ defineTool, queueAnalysis, pendingAnalysis, queueQuote, boundVideo, projectBuild, desk = () => globalThis.__dshMediaDeskHost, projectTools = {}, projectState = project => globalThis.__dshVideoWorkbenchHost?.hypitState({ project }), logger }) {
  const make = (name, description, parameters, run) => {
    try {
      return defineTool({
        name, description, parameters, output: out,
        async execute(args, exec) {
          try {
            const object=boundVideo?.(exec)
            if (name==='video_remake' && ['projects','check','plan'].includes(args?.op)) {
              const command=projectTools[args.op]
              need(typeof command==='function','NO_PROJECT_TOOLS','视频项目服务尚未启用。')
              const project=args.op!=='projects' && object?.path
              need(!project || !args.project || args.project.trim().replace(/\/+$/u,'')===project,'PROJECT_SCOPE','这不是当前视频项目，请先切换对象。')
              const output=await command(project?{...args,project}:args,exec)
              return JSON.stringify(videoCard(name,args,{summary:String(output).slice(0,220),output}))
            }
            if(object?.kind==='project'){
              need(name==='video_build' && !args.draftId, 'PROJECT_SCOPE', '这是独立视频项目。只用当前项目的制作清单报价或制作，不传稿件编号；需要操作另一篇稿子时先切换对象。')
              return JSON.stringify(await projectBuild(object,args,exec.agent.session.id))
            }
            if(object?.draftId){
              need(!args.draftId || args.draftId===object.draftId,'PROJECT_SCOPE','这篇稿子不属于当前视频，请先切换对象。')
              need(!args.title || object.title?.includes(args.title.trim()),'PROJECT_SCOPE','这篇稿子不属于当前视频，请先切换对象。')
              need(!args.platform || args.platform===object.platform,'PROJECT_SCOPE','这个制作版本不属于当前视频，请先切换对象。')
              args={...args,draftId:object.draftId,platform:object.platform}
            }
            const host = desk()
            need(host, 'NO_DESK', '复刻需要「自媒体工作台」（版本 '+MEDIA_DESK_MIN_VERSION+' 以上）。'+MEDIA_DESK_ENTRY+'自媒体工作台后重试。')
            const version = typeof host.version === 'number' && Number.isFinite(host.version) ? host.version : NaN
            need(Number.isFinite(version) && version >= MEDIA_DESK_MIN_VERSION, 'OLD_DESK', '自媒体工作台版本过低（'+(Number.isFinite(version) ? '当前 '+version : '版本未知')+'，需要 '+MEDIA_DESK_MIN_VERSION+' 以上）。'+MEDIA_DESK_ENTRY+'自媒体工作台后重试。')
            need(host.remake, 'NO_DESK', '复刻需要「自媒体工作台」（版本 '+MEDIA_DESK_MIN_VERSION+' 以上）。'+MEDIA_DESK_ENTRY+'自媒体工作台后重试。')
            need(await host.canAccess?.(exec) === true, 'OWNER_REQUIRED', '只有本机所有者发起的对话能读取或修改复刻稿件。请由所有者在 DSH 中发起，并更新自媒体工作台至 0.5 以上。')
            if(object && !object.draftId && !args.draftId && !args.title) throw Error('请先指定要复刻的稿子。')
            const creatorDraftId = object ? '' : host.bound?.(exec) || ''
            const result = await run({platform:object?.platform, ...args, boundId:object?.draftId || creatorDraftId, creatorDraftId }, host, exec)
            if (!object && !isRead(name,args) && result?.show?.id && result.show.part) await host.show?.(result.show.id, result.show.part)
            return JSON.stringify(videoCard(name,args,result))
          } catch (e) { return JSON.stringify(videoCard(name,args,{ error: { code: e.code || 'FAILED', message: e.message || '没有完成。' } })) }
        },
      })
    } catch (error) {
      // A parameter schema DSH refuses shows up as "tool does not exist": say so in the log.
      logger?.warn?.('video-workbench: tool %s not defined (%s)', name, error?.message ?? error)
      throw error
    }
  }

  /** The draft a call is about: by id, by words of its title, else the remake changed most recently. */
  async function target(host, a) {
    if (a.draftId) return host.draft(a.draftId)
    if (a.boundId && !a.title) return host.draft(a.boundId)
    const list = await host.find(a.title || '')
    const remakes = list.filter((d) => d.versions?.some((v) => v.way === 'clone'))
    need(list.length, 'NO_DRAFT', a.title ? `没找到标题里有「${a.title}」的稿子。` : '还没有稿子。先用 desk_draft 开一篇（平台选抖音或小红书，形式视频，做法复刻原片）。')
    need(!a.title || list.length === 1, 'AMBIGUOUS_DRAFT', '有多篇稿子匹配这个标题，请用 desk_draft 列出稿子并指定 draftId。')
    const pick = a.title ? list[0] : remakes[0] || list[0]
    return host.draft(pick.draftId)
  }
  const common = { draftId: str('稿子 ID（desk_draft 返回的）；省略＝这段对话的稿子，或按 title 找，再省略＝最近的复刻稿'), title: str('稿子标题里的字，用来找稿'), platform: { ...str('平台，默认抖音'), enum: ['douyin', 'xiaohongshu'] } }
  async function quote(a,host,exec) {
    const draft = await target(host, a)
    const platform = platformOf(a.platform, draft)
    const show = { kind: 'draft', id: draft.id, part: 'remake' }
    const gaps = gapsOf(draft, platform).filter((g) => g.kind === 'shot')
    if (gaps.length || !draft.plans?.[platform]?.final) return {
      error: gaps.length ? { code: 'GAPS', message: `第 ${gaps.map(g => g.shot).join('、')} 镜还没有素材。` } : { code: 'NOT_FINAL', message: '请先确认当前逐镜方案。' },
      ...(a.quoteOnly !== true && { decision: remakeDecision(draft, platform) }), next: a.quoteOnly ? quoteReport : '如用户尚未作出决定，在当前对话调用 ask_user_question，只问下一项。', show,
    }
    let st = await stateOf(host, draft, platform)
    const needsPreparation = !st.production.stage || st.production.stage === 'idle' || (st.production.stage === 'failed' && !st.production.run)
    if (st.project && (needsPreparation || st.production.stage === 'preparing')) {
      const environment = await projectState(st.project)
      if (environment?.runtime?.ready === false) {
        const summary = environment.executable?.found === false
          ? '当前项目没有可用的视频制作执行器，暂时无法报价。'
          : '当前项目的制作环境尚不可用，暂时无法报价。'
        return { ok: true, draftId: draft.id, platform, stage: 'runtime-unavailable', canBuild: false, summary,
          next: '直接说明缺少执行环境、费用和时长暂未提供，不弹提问卡。停在这里，等待用户自行配置后再询价。', show }
      }
    }
    if (needsPreparation) {
      await host.remake.prepare(draft.id, platform)
      st = await stateOf(host, draft, platform)
    }
    if (st.production.stage === 'preparing') {
      const preparationId = st.production.requestId || st.fresh.remake?.[platform]?.production?.requestId
      const sessionId = exec?.agent?.session?.id
      if (st.production.resumable || st.question) {
        return { ok: true, draftId: draft.id, platform, stage: 'preparing', preparationId, ...preparationPaused(st, a.quoteOnly), show }
      }
      const job = preparationId && sessionId && await queueQuote?.({ draftId: draft.id, platform, preparationId,
        ...(a.quoteOnly===true && {quoteOnly:true}), ...(a.creatorDraftId===draft.id && {creatorOrigin:true}) }, sessionId)
      return { ok: true, draftId: draft.id, platform, stage: 'preparing', preparationId, ...(job && { jobId: job.id }),
        next: job ? '制作文件仍在准备，宿主会继续检查并把报价送回当前对话。本轮无需查询或等待。' : '制作文件仍在准备。', show }
    }
    if (st.production.stage === 'building') return { ok: true, draftId: draft.id, platform, stage: 'building', canBuild: false, next: '当前构建尚未结束，用 video_build op=state 查询进度，无需重新报价或制作。', show }
    const priced = await checkAndPrice(host, st, platform, undefined, a.quoteOnly)
    const preparationId = st.production.requestId || st.fresh.remake?.[platform]?.production?.requestId
    return preparationId ? {...priced, preparationId} : priced
  }

  /** 只改一镜（video_remake 的 op=shot）：画面从哪来、我的画面、台词、生图提示词。 */
  const shot = async (a, host) => {
      const draft = await target(host, a)
      const platform = platformOf(a.platform, draft)
      const plan = await host.plan(draft.id, platform)
      need(plan, 'NO_PLAN', '还没有方案，先 video_remake。')
      const i = a.shot - 1
      need(Number.isInteger(a.shot) && plan.shots[i], 'BAD_SHOT', `方案只有 ${plan.shots.length} 镜。`)
      const patch = Object.fromEntries(['source', 'mine', 'line', 'prompt', 'asset'].filter((k) => typeof a[k] === 'string' && a[k].trim()).map((k) => [k, a[k]]))
      need(Object.keys(patch).length, 'NO_CHANGE', '要说改这一镜的什么：画面来源、画面、台词或提示词。')
      const before = plan.shots[i]
      const uploads = new Set((draft.media || []).filter((item) => item.role === 'asset' && item.platform === platform && item.path).map((item) => item.slot))
      const filledGap = patch.source === 'image' && (before.gap === true || (before.source === 'upload' && !uploads.has(i)))
      const st = await stateOf(host, draft, platform)
      // After a film was accepted a change goes through the production flow, so the other shots are reused.
      if (st.production.stage === 'accepted') {
        await host.remake.action({ draftId: draft.id, platform, action: 'revise', shotIndex: i, shot: patch })
      } else {
        await host.savePlan(draft.id, platform, { ...plan, shots: plan.shots.map((s, k) => (k === i ? { ...s, ...patch, ...(filledGap ? { gap: false } : {}) } : s)) })
      }
      const fresh = await host.draft(draft.id)
      // The picture made for this shot is the draft's asset in that slot (desk addMedia role=asset, slot=i).
      const image = (fresh.media || []).find((m) => m.role === 'asset' && m.platform === platform && m.slot === i && m.path)?.path
      return { ok: true, draftId: draft.id, platform, shot: a.shot, ...(filledGap ? { filledGap: true } : {}), ...(image ? { image } : {}), now: shotsView(fresh, platform)[i], gaps: gapsOf(fresh, platform), decision: remakeDecision(fresh, platform), next: '只改了这一镜。继续制作时处理下一项需要用户决定的事，再定稿和报价。', show: { kind: 'draft', id: draft.id, part: 'shots' } }
  }

  return [
    make('video_remake', [
      '复刻原片：学一条原片的结构，画面用用户的素材，缺的再生成。任何对话里都能用。',
      'start：把原片（original，本机路径）和已有的素材（assets，本机路径数组）交给 Hypit，逐帧分析后写 1:1 方案（原片几镜方案几镜）。后台分析立即返回，由宿主在当前对话接着处理下一步；只分析时填 analysisOnly=true。',
      'projects：列出项目；check：检查源文件；plan：分析本地执行清单。三项都不会制作。',
      'state：读取原项目的阶段和最近进度。用户仅追问进度时用它。制作没有按时长停止的规则。',
      'followup：状态确认 Hypit 已闲置且文件尚未写回，用户明确要求催它继续时，在同一项目续接；不触发收费构建。',
      'final：用户看过方案说可以了，记下方案定稿（之后才能报价）。',
      'shot：只改方案里的一镜（shot 从 1 开始，其余镜头不动）：画面从哪来（source）、我的画面（mine）、台词（line）、生图提示词（prompt）。改过后方案的定稿会撤掉，要再定一次。',
      '原片必须是用户自己保存的文件；不要替用户下载平台上的视频。',
    ].join(''), {
      op: { ...str('操作', true), enum: ['start', 'state', 'final', 'followup','projects','check','plan','shot'] },
      shot: { type: 'integer', description: 'shot：第几镜，从 1 开始' },
      source: { ...str('shot：画面从哪来'), enum: Object.keys(SOURCES) },
      mine: str('shot：我的这一镜画面'), line: str('shot：这一镜的台词'), prompt: str('shot：生图提示词'), asset: str('shot：source=upload 时要用户准备什么'),
      ...common,
      confirmed: { type: 'boolean', description: 'followup：用户已明确要求在原项目继续' },
      project:str('check / plan：项目目录'), roots:str('projects：根目录'), source:str('check：源文件'), run:str('plan：执行清单'),
      original: str('start：原片的本机路径（用户发到对话里的视频）'),
      analysisOnly: { type: 'boolean', description: '用户明确只要分析时填 true。后台分析完成后只汇报方案，不推进制作。' },
      brief: str('start：用户的新片要求、新文案、已确认产品事实、目标时长和限制。将当前对话中的具体要求传给 Hypit；只给标题会丢失上下文。最多 16000 字。'),
      assets: { type: 'array', items: { type: 'string' }, description: 'start：用户已有素材的本机路径（图片、视频），先放进备用' },
    }, async (a, host, exec) => {
      if (a.op === 'shot') return shot(a, host)
      const draft = await target(host, a)
      const platform = platformOf(a.platform, draft)
      const show = { kind: 'draft', id: draft.id, part: 'remake' }
      const assets = (a.assets || []).slice(0,20)
      const ref = draft.refs?.[platform]
      const input = {draftId:draft.id,platform,original:a.original,brief:a.brief,assets,
        ...(!a.original && ref?.video && {boundReference:JSON.stringify([ref.video,ref.at])}),
        ...(a.analysisOnly===true && {analysisOnly:true}),...(a.creatorDraftId===draft.id && {creatorOrigin:true})}
      if (['state','final','start'].includes(a.op)) {
        const job = await pendingAnalysis?.(draft.id, platform)
        const current = draft.remake?.[platform]
        if (job && a.op === 'start') assertAnalysisIntent(job,input,exec?.agent?.session?.id)
        if (job && (current?.requestId !== job.id || !current.analysis?.ready &&
            (a.op !== 'state' || !current.hypitSessionId && !current.analysisError))) {
          need(a.op !== 'final', 'ANALYSIS_PENDING', '当前这轮原片分析尚未完成，请稍后用 state 查看；不能把上一轮方案定稿。')
          return { ok: true, draftId: draft.id, platform, title: draft.title, jobId: job.id,
            ...(a.op === 'start' && { started: true, reused: true }), stage: 'analysing',
            project: current?.project || '', analysisReady: false, planFinal: false, shots: [], gaps: [], show,
            next: '后台分析已提交。本轮无需等待，结果会回到当前对话。' }
        }
      }
      if (a.op === 'start' && !a.original && draft.plans?.[platform]?.shots?.length) {
        const planCopy = planCardCopy(draft, platform)
        return { ok: true, reused: true, draftId: draft.id, platform, shots: planCopy && draft.plans[platform].shots.length, planCopy,
          ...(a.analysisOnly !== true && { decision: remakeDecision(draft, platform) }), show: { kind: 'draft', id: draft.id, part: 'shots' } }
      }
      if (a.op === 'followup') {
        need(a.confirmed === true, 'CONFIRM_FOLLOWUP', '用户明确要求续接原项目后再继续。')
        need(typeof host.remake.followup === 'function', 'UNAVAILABLE', '请更新自媒体工作台后再续接。')
        const result = await host.remake.followup({ draftId: draft.id, platform })
        const preparationId = draft.remake?.[platform]?.production?.requestId
        const sessionId = exec?.agent?.session?.id
        if (result.queued && preparationId && sessionId) await queueQuote?.({ draftId: draft.id, platform, preparationId, attempt: exec.callId,
          ...(a.creatorDraftId===draft.id && {creatorOrigin:true}) }, sessionId)
        return { ok: true, queued: result.queued, ...(result.handoff && {handoff:result.handoff}), next: result.queued ? '已在原项目续接，工作台会将结果送回当前对话。' : '原项目已有工作在进行或等待回答，用 state 核对。', show }
      }
      if (a.op === 'start' && queueAnalysis) {
        need(a.original || draft.refs?.[platform]?.video,'NO_ORIGINAL','请把原片拖进对话。')
        if(a.original)await localFile(a.original,'原片')
        for(const file of assets)await localFile(file,'素材')
        const job=await queueAnalysis(input,exec?.agent?.session?.id,exec?.callId)
        return {ok:true,started:true,draftId:draft.id,platform,jobId:job.id,show,next:'后台分析已提交。本轮无需等待，结果会回到当前对话。'}
      }
      if (a.op === 'start') {
        let reference = draft.refs?.[platform] ? { shots: draft.refs[platform].shots.length } : null
        if (a.original) {
          await localFile(a.original, '原片')
          reference = (await host.takeFile({ draftId: draft.id, platform, role: 'reference', file: a.original, name: basename(a.original) })).reference
        }
        need(reference, 'NO_ORIGINAL', '复刻要原片。请用户把自己保存的原片发到对话里，再带上 original（它的本机路径）调一次。没有原片也想做，就按稿子写分镜（desk_write，way=clone）。')
        const spare = []
        for (const file of (Array.isArray(a.assets) ? a.assets : []).slice(0, 20)) {
          await localFile(file, '素材')
          // Before there is a plan the shot is unknown: they wait as spare material, and Hypit is told about them.
          spare.push((await host.takeFile({ draftId: draft.id, platform, role: 'spare', file, name: basename(file), reuseSpare: true })).media)
        }
        const sourceSessionId = exec?.agent?.session?.id
        await host.remake.start({ draftId: draft.id, platform, brief: a.brief, ...(sourceSessionId && {sourceSessionId}) })
        return { ok: true, draftId: draft.id, platform, started: true, reference, assets: spare.length, next: 'Hypit 在逐帧看原片、写方案，要几分钟。告诉用户可以先去做别的；之后用 op=state 看方案和还差什么。', show }
      }
      if (a.op === 'final') {
        const st = await stateOf(host, draft, platform)
        need(st.analysis?.ready !== false, 'ANALYSIS_PENDING', st.error || '当前这轮原片分析尚未完成，请稍后用 state 查看；不能把上一轮方案定稿。')
        const plan = await host.plan(draft.id, platform)
        need(plan, 'NO_PLAN', '还没有方案。')
        await host.savePlan(draft.id, platform, plan, { final: true })
        const decision = remakeDecision(await host.draft(draft.id), platform)
        return { ok: true, draftId: draft.id, platform, final: true, decision, next: decision ? '方案已定稿。继续制作时处理尚未决定的素材。' : '方案和素材已就绪。用户要求制作时立即调用 video_build(op="quote")，不再重复询问是否报价。', show }
      }
      const st = await stateOf(host, draft, platform)
      const awaitingAnalysis = st.analysis?.ready === false
      const gaps = awaitingAnalysis ? [] : gapsOf(st.fresh, platform)
      const plan = awaitingAnalysis ? null : st.fresh.plans?.[platform]
      return { ok: true, draftId: draft.id, platform, title: st.fresh.title, project: st.project,
        // Hypit's chat runs for the analysis and again while it prepares production: which one it is depends on the plan.
        stage: st.production.stage !== 'idle' ? st.production.stage : st.running && !plan ? 'analysing' : !plan ? (st.fresh.refs?.[platform] ? 'no-plan' : 'no-original') : plan.final ? 'plan-final' : 'plan-ready',
        ...(st.error ? { error: st.error } : {}), analysisReady: st.analysis?.ready ?? null, planFinal: Boolean(plan?.final), shots: awaitingAnalysis ? [] : shotsView(st.fresh, platform), gaps,
        ...(st.last ? { last: st.last } : {}), ...(st.steps.length ? { steps: st.steps } : {}), ...(st.question ? { question: st.question } : {}),
        ...(plan && st.production.stage === 'idle' && { decision: remakeDecision(st.fresh,platform) }),
        ...(st.unreachable ? { statusUnavailable: true } : {}), ...(st.production.waiting || st.production.resumable ? { waiting: !!st.production.waiting, resumable: !!st.production.resumable, statusDetail: st.production.error } : {}),
        next: st.production.stage === 'preparing' ? 'Hypit 在按定稿写制作文件（不花钱），稍后用 video_build 的 quote 拿报价。' : st.running && !plan ? 'Hypit 正在写当前这轮方案，尚未完成；上一轮方案不能代替本轮结果，稍后用 state 再看。' : awaitingAnalysis ? (st.error || '当前这轮分析尚未写回，请在视频工作台查看进度后再用 state。') : !plan ? '还没有方案：先 op=start。' : gaps.length ? `还差 ${gaps.length} 样。一样一样问用户怎么补（每样给 gaps 里的选项），不要一次全问。` : plan.final ? '都齐了，可以报价（video_build 的 quote）。' : '都齐了。请用户看一眼方案；他说可以了，用 op=final 定稿，再报价。',
        show }
    }),

    make('video_assets', [
      '复刻项目的素材，按角色放：shot 某一镜的画面（shot 填第几镜，从 1 开始）/ narration 旁白 / bgm 伴奏。文件按本机路径给（file），别的插件做出来的文件（比如声音工作台配好的旁白）直接用它的路径，不用重新上传。',
      'add：放进去。none=true：这个角色不要（不要旁白 / 成片不放音乐，发布时在平台里选）。list：现在有什么。remove：拿掉。',
    ].join(''), {
      op: { ...str('操作', true), enum: ['add', 'list', 'remove'] },
      ...common,
      role: { ...str('角色'), enum: ['shot', 'narration', 'bgm'] },
      file: str('add：本机文件的完整路径'),
      spare: { type: 'integer', description: 'add（role=shot）：不给 file，改用第几个备用素材（list 里的 spare，从 1 开始）' },
      shot: { type: 'integer', description: 'role=shot：第几镜，从 1 开始' },
      none: { type: 'boolean', description: 'add（narration / bgm）：true＝不要这一项' },
      label: str('add：给用户看的名字，例如「我 · 本人 · 9.6 秒」'),
      seconds: { type: 'number', description: 'add（narration / bgm）：时长，秒' },
      by: str('add：谁做的，例如「声音工作台」'),
    }, async (a, host) => {
      const draft = await target(host, a)
      const platform = platformOf(a.platform, draft)
      const show = { kind: 'draft', id: draft.id, part: 'remake' }
      const done = async (extra) => { const fresh = await host.draft(draft.id); const gaps = gapsOf(fresh, platform); return { ok: true, draftId: draft.id, platform, ...extra, gaps, decision: remakeDecision(fresh, platform), next: gaps.length ? `还差 ${gaps.length} 样：${gaps.map((g) => (g.kind === 'shot' ? `第 ${g.shot} 镜` : g.what)).join('、')}。` : '素材都齐了。', show } }
      if (a.op === 'list') {
        const audio = draft.remake?.[platform]?.audio || {}
        return done({ shots: (draft.media || []).filter((m) => m.role === 'asset' && m.platform === platform).map((m) => ({ shot: m.slot + 1, source: m.source || '' })), spare: spareOf(draft, platform).map((m, i) => ({ spare: i + 1, name: m.source || '' })), narration: audio.narration || (audio.noNarration ? '不要旁白' : null), bgm: audio.bgm || (audio.noBgm ? '成片不放音乐' : null) })
      }
      need(['shot', 'narration', 'bgm'].includes(a.role), 'NO_ROLE', '要说素材的角色：某一镜的画面（shot）、旁白（narration）还是伴奏（bgm）。')
      if (a.role === 'shot') {
        const plan = draft.plans?.[platform]
        need(Number.isInteger(a.shot) && a.shot >= 1 && (!plan || plan.shots[a.shot - 1]), 'BAD_SHOT', plan ? `方案只有 ${plan.shots.length} 镜，shot 填 1–${plan.shots.length}。` : '还没有方案，先 video_remake。')
        if (a.op === 'remove') { need(false, 'USE_SHOT', '拿掉某一镜的素材：用 video_remake(op=\"shot\") 把这一镜改成生成或文字画面。') }
        const kept = Number.isInteger(a.spare) ? spareOf(draft, platform)[a.spare - 1] : null
        need(!Number.isInteger(a.spare) || kept, 'BAD_SPARE', '没有这个备用素材。先 op=list 看有哪些。')
        const file = kept ? kept.path : a.file
        await localFile(file, '素材')
        await host.takeFile({ draftId: draft.id, platform, role: 'asset', file, slot: a.shot - 1, name: a.label || kept?.source || basename(file) })
        // A shot that was to be generated now has the user's own picture: it becomes an upload shot.
        if (plan && plan.shots[a.shot - 1].source !== 'upload') await host.savePlan(draft.id, platform, { ...plan, shots: plan.shots.map((s, i) => (i === a.shot - 1 ? { ...s, source: 'upload', asset: s.asset || kept?.source || basename(file) } : s)) })
        return done({ added: { role: 'shot', shot: a.shot } })
      }
      if (a.op === 'remove') { await host.audio(draft.id, platform, a.role, null); return done({ removed: a.role }) }
      if (a.none === true) { await host.audio(draft.id, platform, a.role, { none: true }); return done({ [a.role]: 'none' }) }
      const info = await localFile(a.file, a.role === 'narration' ? '旁白' : '伴奏')
      need(/\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(a.file), 'BAD_AUDIO', '旁白和伴奏要音频文件（wav、mp3、m4a）。')
      need(info.size <= 200 * 1024 * 1024, 'TOO_LARGE', '音频最大 200 MB。')
      await host.audio(draft.id, platform, a.role, { label: a.label || basename(a.file), file: a.file, seconds: a.seconds, by: a.by || '' })
      return done({ added: { role: a.role, label: a.label || basename(a.file) } })
    }),

    make('video_build', [
      'quote：检查并报价；不制作。复刻的制作。start：开始制作——必须带 quoteId（本版报价返回的）和 confirmed=true，而且只有用户在对话里明确确认了这次报价才能带。state：进度和做好的成片。',
      'accept：用户看过成片说采用，把这一版放回稿子（带 buildId 和 output）；还没预览过会先返回预览地址。制作完成会放回稿件供审看，采用操作另行确认。styles：列竖屏讲解动画画风和样图路径（只读），给用户看图选画风。',
    ].join(''), {
      op: { ...str('操作', true), enum: ['quote','start','state','accept','styles'] },
      ...common,
      run:str('独立视频项目有多份制作清单时，填当前项目的相对 .svrun 路径'),
      quoteId: str('start：本版报价返回的 quoteId'),
      quoteOnly: { type: 'boolean', description: 'quote：用户只询价时填 true，拿到报价后直接给出结果。' },
      confirmed: { type: 'boolean', description: 'start：用户已经确认这次报价' },
      buildId: str('accept：成片的 buildId'), output: str('accept：成片的 output，通常是 final.video'),
    }, async (a, host, exec) => {
      if (a.op==='quote') return quote(a,host,exec)
      if (a.op==='styles') return { ok: true, styles: artStyleCandidates(globalThis.__dshVideoWorkbenchHost), next: '挑三套最合适的，用 ask_user_question 摆出来：label 写画风名，description 写一句为什么 + 「图：preview 路径」，工作台会画成看图选。' }
      const draft = await target(host, a)
      const platform = platformOf(a.platform, draft)
      const show = { kind: 'draft', id: draft.id, part: 'film' }
      // 查进度 / 采用只对稿子里真实存在的这一版操作；问到了别的平台就直说，不按抖音静默查空。
      if (a.op === 'state' || a.op === 'accept') {
        const other = PLATFORM_NAMES.find(name => name !== platform && draft.remake?.[name]?.production)
        need(!other || draft.remake?.[platform]?.production, 'PLATFORM_MISMATCH',
          `这篇稿子的这一版制作在${platformLabel(other)}上，不是${platformLabel(platform)}。请带 platform:"${other}" 再试。`)
      }
      if (a.op === 'start' && a.confirmed === true) {
        const st = await stateOf(host, draft, platform)
        const film = st.fresh.videos?.[platform + ':clone'] || Object.entries(st.fresh.videos || {}).find(([key]) => key.startsWith(platform + ':'))?.[1]
        const review = st.production.stage === 'review' || st.fresh.remake?.[platform]?.production?.stage === 'review'
        if (review && film?.path) {
          const seconds = Number(film.duration) || 0
          const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
          return { ok: true, reused: true, draftId: draft.id, platform, stage: 'review', filmVersion: Number(film.version) || 1, summary: clock + ' · 已挂回这一篇', ...(film.poster ? { poster: film.poster } : {}), show }
        }
      }
      if (a.op === 'start') {
        need(a.confirmed === true && a.quoteId, 'CONFIRM_QUOTE', '开始制作前要先报价（video_build 的 quote），把花费告诉用户；用户明确确认后，带 quoteId 和 confirmed=true 再调。')
        const {jobId}=await host.remake.submit({ draftId:draft.id,platform,quoteId:a.quoteId,confirmed:true,sessionId:exec?.agent?.session?.id })
        return { ok: true, draftId: draft.id, platform, jobId, started: true, next: '在后台制作，要几分钟。告诉用户可以先去做别的；之后用 op=state 看进度。', show }
      }
      const st = await stateOf(host, draft, platform)
      const p = st.production
      if (a.op === 'state') {
        return { ok: true, draftId: draft.id, platform, stage: p.stage, ...(p.error ? { error: p.error } : {}), build: p.build ? { id: p.build.id || '', status: p.build.status, summary: p.build.summary || '', progress: p.build.progress || null } : null,
          results: (p.results || []).map((r) => ({ buildId: r.buildId, output: r.output, label: r.label || '' })), accepted: p.accepted || null,
          next: p.stage === 'review' ? '成片做好了。请用户在视频成果区预览；他说采用，用 op=accept；说要改哪一镜，用 video_remake(op=\"shot\")。' : p.stage === 'accepted' ? '已采用。可以导出发布包（desk_export）。' : p.stage === 'building' ? '还在做。' : '', show }
      }
      const r = (p.results || []).find((x) => (!a.buildId || x.buildId === a.buildId) && (!a.output || x.output === a.output))
      need(p.stage === 'review' || p.stage === 'accepted', 'NOT_READY', '还没有做好的成片。')
      need(r, 'BAD_OUTPUT', '没有这一版成片。先 op=state 看有哪些。')
      // The film is looked at before it is written back: a first call opens the preview and stops there.
      const seen = p.reviewed?.buildId === r.buildId && p.reviewed?.output === r.output
      const inlineFilm = st.fresh.videos?.[`${platform}:clone`]
      if (!seen && a.creatorDraftId === draft.id && r.output === 'final.video' && inlineFilm?.path && inlineFilm.source === `Hypit · ${r.buildId}`) {
        return { ok: true, draftId: draft.id, platform, preview: { buildId: r.buildId, output: r.output, inline: true }, accepted: null,
          next: '成片已在自媒体工作台成稿页。请用户就地播放，明确说采用后再调用同版 op=accept。', show }
      }
      if (a.op === 'preview' || !seen) {
        const opened = await host.remake.action({ draftId: draft.id, platform, action: 'studio', buildId: r.buildId, output: r.output })
        return { ok: true, draftId: draft.id, platform, preview: { buildId: r.buildId, output: r.output, url: opened?.url || '' }, accepted: null,
          next: `把预览地址给用户（${opened?.url || '视频工作台里也能看'}），请他看一眼成片。他看完说采用，再 op=accept（buildId=${r.buildId}, output=${r.output}）；说要改哪一镜，用 video_remake(op=\"shot\")。`, show }
      }
      await host.remake.action({ draftId: draft.id, platform, action: 'accept', buildId: r.buildId, output: r.output })
      return { ok: true, draftId: draft.id, platform, accepted: { buildId: r.buildId, output: r.output }, next: '成片已放回稿子。可以导出发布包（desk_export）。', show }
    }),
  ]
}

/** Internal compatibility for the previous host release. Never publish the old keys to an agent. */
export async function invokeVideoTool(tools,name,args,exec) {
  const aliases={video_quote:['video_build','quote'],hypit_check:['video_remake','check'],hypit_plan:['video_remake','plan'],hypit_projects:['video_remake','projects']}
  const [key,op]=aliases[name] || [name,args?.op]
  const tool=tools.find(t=>t.name===key)
  need(tool,'NO_TOOL','暂不支持这个视频操作。')
  return JSON.parse(await tool.execute({...args,op},exec))
}

/** The short note every conversation gets, so remake requests reach these tools from anywhere. */
export const VIDEO_ROUTING = [outcomeGuide,
  '## 复刻原片（视频工作台）',
  '用户要照一条视频复刻时，在当前对话里直接做：video_remake（原片和素材 → 方案 → 还差什么）、video_assets（画面、旁白、伴奏放进去）、video_remake 的 op=shot（改一镜）、video_build（quote 报价、start 制作、state 查进度、accept 采用）。稿子在自媒体工作台里（desk_draft）。',
  '原片可以由用户发到对话，来自原帖时先用自媒体工作台的 desk_origin 获取。背景回执会回到当前对话；用户要求向前推进时，已决定的直接执行，缺的素材一样一样问。工具回执含 decision 时，在需要用户决定的同一轮原样用 ask_user_question 展示，回答后执行选定动作并继续，不以文字汇报结束。有「先空着」或「先暂停」时尊重该选择，不重复追问。仅查询进度、只做分析时汇报实际结果。旁白用 voice_narrate 按稿配音；需要手动采纳文件时用 video_assets。',
  'Hypit 项目默认用本地媒体处理和合成。需要生成素材时，让对应工作台使用「接口与密钥」已配置的服务，按各自流程确认后生成，再用 video_assets 关联本地成果。缺少配置时保留待补素材，继续可在本机做的步骤，保持项目当前选定的 Runtime Profile。',
  '用户只询价时传 video_build(op="quote", quoteOnly=true)，直接交付报价。要制作时在有效报价后用 ask_user_question 确认，用户同意后才带 confirmed=true 开工。制作完成优先在来源自媒体工作台播放成片。回复使用用户熟悉的操作和成果名称。',
].join('\n')

/** The small skills behind these tools: installed or updated from DSH Deck once, a little after start, without asking. */
export function ensureSkills(names, logger, label, delay = 20_000) {
  const timer = setTimeout(async () => {
    const deck = globalThis.__dshDeckSkills
    if (typeof deck?.ensure !== 'function') return
    try {
      const done = await deck.ensure(names)
      const changed = done.filter((x) => x.state === 'installed' || x.state === 'updated')
      if (changed.length) logger?.info?.('%s: skills %s', label, changed.map((x) => `${x.name}@${x.version}`).join(', '))
    } catch (error) { logger?.warn?.('%s: skills not checked (%s)', label, error?.message ?? error) }
  }, delay)
  timer.unref?.()
  return () => clearTimeout(timer)
}
