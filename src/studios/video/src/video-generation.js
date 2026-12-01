import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { homedir } from 'node:os'
import { atomic } from './atomic.js'
import { jobKey } from './object-jobs.js'
import { videoDecision } from './video-card.js'
import { mediaDeskOrNull } from './media-desk.js'

const PROVIDER = 'magi2'
const MODEL = 'magi-2'
const RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']
const RESOLUTION = '1080p'
const QUOTE_TTL = 30 * 60_000
const JOB_TTL = 60 * 60_000
const POLL_MS = 10_000
const LIMIT = 12 * 1024 * 1024
const IMAGE_MIMES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }
const VIDEO_MIMES = { 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm' }
const ID = /^[a-f0-9]{64}$/u
const VERSION_ID = /^magi2-([a-f0-9]{64})$/u
const TASK_ID = /^[\w.:-]{1,200}$/u
const APPROVE = '按本次报价开始'
const DECLINE = '先不做'
const MISSING = '请在「设置 → 接口与密钥 → 生视频」配置 Sand.ai MAGI-2 密钥。'
const KIND = 'magi2-video'

export const GENERATION_TOOL = 'video_generate'
export const GENERATION_JOB = KIND
export const GENERATION_GUIDE = '用户明确选择 Sand.ai MAGI-2 时，调用 video_generate 并传 provider=magi2。用户只要求生成新视频且未指定模型时，可以调用 video_generate 不传 provider；工具只在 MAGI-2 被设置为生视频默认通道时给报价。现有视频复刻、剪辑流程继续使用各自工具。先 quote，再把 decision 原样交给 ask_user_question，用户选择「按本次报价开始」后才 start；用户只询价时传 quoteOnly=true 并直接回复。首尾帧或参考图使用当前对话实际上传的图片附件。后台完成后主动通知，查询只用 status。'

function fail(code, message) { return Object.assign(new Error(message), { code }) }
function readJson(file) { return readFile(file, 'utf8').then(JSON.parse).catch(error => { if (error.code !== 'ENOENT') throw error; return null }) }
function money(cents) { return 'US$' + (cents / 100).toFixed(2) }
function questionId(quoteId) { return 'magi2-' + quoteId }
function taggedVersion(jobId) { return 'magi2-' + jobId }

function bodyOf(content) {
  try { return JSON.parse(content.filter(part => part.type === 'text').map(part => part.text).join('')) }
  catch { return null }
}

function approvedQuote(events, quoteId, quote) {
  const question = generationDecision(quoteId, quote.summary, quote.cents).questions[0]
  const calls = new Set()
  let approved = false
  for (const { type, data } of events) {
    if (type === 'tool/call' && data.name === 'ask_user_question') {
      try {
        const args = typeof data.arguments === 'string' ? JSON.parse(data.arguments) : data.arguments
        if (args?.questions?.length !== 1) continue
        const [incoming] = args.questions
        if (incoming.id === question.id && incoming.question === question.question && incoming.header === question.header && incoming.multi_select !== true && incoming.options?.length === question.options.length && question.options.every((option, i) => option.label === incoming.options[i]?.label && option.description === incoming.options[i]?.description)) calls.add(data.callId)
      } catch {}
    }
    let response
    if (type === 'tool/result' && calls.has(data.message?.toolCallId) && !data.message.isError) {
      response = bodyOf(data.message.content)
    } else if (type === 'user/message' && data.source?.kind === 'user-question-reply' && data.source.outcome === 'answered' && calls.has(data.source.callId)) {
      const reply = bodyOf(data.content)
      if (reply?.kind === 'answer_to_pending_question' && reply.tool === 'ask_user_question' && reply.callId === data.source.callId) response = reply
    }
    const answer = Array.isArray(response?.answers) && response.answers.find(item => item.id === question.id)
    if (answer) approved = Array.isArray(answer.selected) && answer.selected.length === 1 && answer.selected[0] === APPROVE
  }
  return approved
}

function attachment(events, requested, dshHome) {
  for (const { type, data } of events) {
    if (type !== 'user/message' || data.source?.kind !== 'user') continue
    for (const part of data.content || []) {
      const item = part.attachment
      const digest = item?.attachmentId?.match(/^sha256:([a-f0-9]{64})$/u)?.[1]
      if (!digest || !item.name || item.name !== basename(item.name) || !['file', 'image'].includes(part.type)) continue
      const mime = IMAGE_MIMES[extname(item.name).toLowerCase()]
      if (!mime) continue
      const file = join(dshHome, 'attachments', 'v1', 'files', digest.slice(0, 2), digest, item.name)
      if (requested === file || requested === item.attachmentId) return { file, mime, digest }
    }
  }
  throw fail('ATTACHMENT_REQUIRED', '请把这张参考图拖进当前对话。支持 JPEG、PNG、WebP，单张最大 12 MB。')
}

async function imageData(reference) {
  if (!reference) return undefined
  const info = await stat(reference.file).catch(() => null)
  if (!info?.isFile() || !info.size || info.size > LIMIT) throw fail('INVALID_FRAME', '参考图已移走、为空或超过 12 MB。')
  const bytes = await readFile(reference.file)
  if (createHash('sha256').update(bytes).digest('hex') !== reference.digest) throw fail('INVALID_FRAME', '参考图已变更，请重新上传并确认报价。')
  return `data:${reference.mime};base64,${bytes.toString('base64')}`
}

function ownerKey(object, sessionId) {
  return object.kind === 'home' ? jobKey('video-chat', sessionId) : jobKey('video-object', object.id)
}

function objectFolder(base, owner) { return join(base, 'generated-video', owner) }

async function linkedObject(host, exec, platform) {
  const desk = mediaDeskOrNull()
  const draftId = desk?.bound?.(exec)
  if (!draftId || await desk.canAccess?.(exec) !== true) return null
  const objects = (await host.native.catalog()).filter(object => (object.draftId === draftId || object.source?.kind === 'creator' && object.source.id === draftId) && (!platform || object.platform === platform))
  if (objects.length !== 1) throw fail('VIDEO_SCOPE', '请先在自媒体工作台打开已关联的那条视频，再从对应视频对话生成。')
  return objects[0]
}

async function resolveScope(host, args, exec) {
  const session = exec?.agent?.session
  const sessionId = session?.id
  const principal = exec?.agent?.ctx?.invocation?.peer?.principal
  if (!sessionId || principal && principal.kind !== 'owner') throw fail('OWNER_REQUIRED', '只有本机所有者可发起视频生成。')
  if (!host.native) throw fail('VIDEO_SCOPE', '视频工作台正在启动，请稍后重试。')
  await host.native.ready
  if (host.native.archivedSessions().has(sessionId)) throw fail('VIDEO_SCOPE', '已归档的对话只供查看。')
  const native = host.native.sessions[sessionId]
  const object = native || await linkedObject(host, exec, args.platform)
  if (!object || object.kind === 'archive' || args.platform && object.platform !== args.platform) throw fail('VIDEO_SCOPE', '请在这条视频所属的工作台对话中生成。')
  return { object, sessionId, owner: ownerKey(object, sessionId), events: session.snapshotEvents?.() || [], creatorDraftId: native ? '' : object.draftId || object.source?.id }
}

export function createGenerationTool(defineTool, host) {
  return defineTool({
    name: GENERATION_TOOL,
    description: '在当前视频工作台对话通过 Sand.ai MAGI-2 文生视频或首帧生视频。在 quote 确认时长、画幅和费用，用户在问题卡选择同意后用 start 提交，用 status 查询。生成结果出现在成果区。',
    parameters: {
      op: { type: 'string', required: true, enum: ['quote', 'start', 'status'] },
      provider: { type: 'string', enum: [PROVIDER], description: '仅在用户明确选择 MAGI-2 时传 magi2；否则使用设置中当前的生视频默认通道' },
      prompt: { type: 'string', description: '生成提示词' },
      firstFrame: { type: 'string', description: '当前对话用户上传的首帧图的附件编号或完整本机路径' },
      lastFrame: { type: 'string', description: '可选尾帧，须与首帧同时提供，来自当前对话附件' },
      referenceImages: { type: 'array', items: { type: 'string' }, description: '可选 1 至 10 张当前对话的参考图；不能与首尾帧同用' },
      duration: { type: 'integer', description: '4 到 30 秒，省略时使用 MAGI-2 配置的默认值' },
      ratio: { type: 'string', enum: RATIOS, description: '画幅，省略时使用 MAGI-2 配置的默认值' },
      audio: { type: 'boolean', description: '是否生成音频，省略时使用 MAGI-2 配置的默认值' },
      platform: { type: 'string', enum: ['douyin', 'xiaohongshu'], description: '仅自媒体稿有多个关联视频版本时，指定当前关联版本' },
      quoteOnly: { type: 'boolean', description: '用户只询价时为 true' },
      quoteId: { type: 'string', description: '开始时使用本次报价回执' },
      confirmed: { type: 'boolean', description: '实际收到本次报价确认后才传 true' },
      jobId: { type: 'string', description: '查询指定生成任务回执；不传则读当前对话最近一次' },
    },
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    async execute(args, exec) {
      try { return JSON.stringify(await generationCommand(host, args, exec)) }
      catch (error) { return JSON.stringify({ error: { code: error.code || 'GENERATION_FAILED', message: error.message || '无法完成视频生成操作。' } }) }
    },
  })
}

export function videoHub(host) {
  try { return host.ctx.get?.('mediaProviders') }
  catch { return undefined }
}

async function availableHub(host) {
  const hub = videoHub(host)
  if (!hub?.submitVideo || !hub.queryVideo || !hub.downloadVideo || typeof hub.status !== 'function') throw fail('MEDIA_PROVIDERS_MISSING', '请启用并更新「接口与密钥」插件后再使用 MAGI-2。')
  const configured = (await hub.status())?.video
  if (!configured || !Object.hasOwn(configured, PROVIDER)) throw fail('MEDIA_PROVIDERS_OLD', '请更新「接口与密钥」插件以使用 Sand.ai MAGI-2。')
  if (!configured[PROVIDER]) throw fail('MISSING_KEY', MISSING)
  return hub
}

async function pricedSettings(hub) {
  const settings = await hub.settings?.('video', PROVIDER)
  const price = settings?.pricing
  if (price?.currency !== 'USD' || !Number.isSafeInteger(price.centsPerSecond) || price.centsPerSecond <= 0) throw fail('PRICE_UNAVAILABLE', '无法读取 MAGI-2 的公示价格，请更新「接口与密钥」插件。')
  return settings
}

function generationDecision(quoteId, summary, cents) {
  const decision = videoDecision(questionId(quoteId), '开始用 MAGI-2 生成视频？', [
    { label: APPROVE, description: summary },
    { label: DECLINE, description: '保留当前视频项目' },
  ], summary)
  decision.questions[0].header = `价格：${money(cents)}｜用时：暂未提供`
  return decision
}

async function newQuote(host, args, scope) {
  const hub = await availableHub(host)
  if (args.provider !== PROVIDER && await hub.defaultProvider?.('video') !== PROVIDER) throw fail('PROVIDER_SELECTION_REQUIRED', '请在对话中明确选择 MAGI-2，或在「接口与密钥 → 生视频」设为默认通道。')
  const settings = await pricedSettings(hub)
  const { centsPerSecond } = settings.pricing
  const { object, sessionId, owner, events } = scope
  const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : ''
  const refs = args.referenceImages || []
  if (!Array.isArray(refs) || refs.length > 10 || refs.length && (args.firstFrame || args.lastFrame)) throw fail('INVALID_FRAME', '最多 10 张参考图，不能与首尾帧图混用。')
  if ((!prompt && !args.firstFrame && !refs.length) || prompt.length > 4000) throw fail('INVALID_PROMPT', '请输入视频描述或上传参考图。描述最多 4000 字。')
  const duration = args.duration ?? settings.defaults?.duration ?? 5
  const ratio = args.ratio ?? settings.defaults?.ratio ?? '16:9'
  if (!Number.isInteger(duration) || duration < 4 || duration > 30 || !RATIOS.includes(ratio)) throw fail('INVALID_PARAMS', '时长须为 4 至 30 秒的整数。请选择支持的画幅。')
  if (args.lastFrame && !args.firstFrame) throw fail('INVALID_FRAME', '尾帧需要和首帧一起提供。')
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const firstFrame = args.firstFrame ? attachment(events, args.firstFrame, dshHome) : undefined
  const lastFrame = args.lastFrame ? attachment(events, args.lastFrame, dshHome) : undefined
  const referenceImages = refs.map(ref => attachment(events, ref, dshHome))
  for (const ref of [firstFrame, lastFrame, ...referenceImages]) await imageData(ref)
  const cents = duration * centsPerSecond
  const audio = args.audio ?? settings.defaults?.audio ?? true
  const media = lastFrame ? '首尾帧生视频' : firstFrame ? '首帧生视频' : referenceImages.length ? `${referenceImages.length} 张参考图生视频` : '文生视频'
  const summary = `${media} · ${duration} 秒 · ${ratio} · ${RESOLUTION} · ${audio ? '有声' : '静音'} · ${money(cents)}`
  const quote = { ok: true, provider: PROVIDER, model: MODEL, duration, ratio, resolution: RESOLUTION, audio, summary, price: { cents, currency: 'USD', centsPerSecond } }
  if (args.quoteOnly === true) return quote
  const quoteId = jobKey(randomUUID(), owner, sessionId)
  const folder = objectFolder(host.native.base, owner)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await writeFile(join(folder, `quote-${quoteId}.json`), JSON.stringify({ owner, sessionId, prompt, firstFrame, lastFrame, referenceImages, duration, ratio, audio, summary, cents, centsPerSecond, createdAt: Date.now() }), { flag: 'wx', mode: 0o600 })
  const decision = generationDecision(quoteId, summary, cents)
  return { ...quote, quoteId, decision, show: { kind: 'video', id: object.id, part: 'player' }, next: '把 decision 原样交给 ask_user_question，用户选择按本次报价开始后调用 start。' }
}

export async function generationCommand(host, args, exec) {
  const scope = await resolveScope(host, args, exec)
  if (args.op === 'quote') return newQuote(host, args, scope)
  const { object, sessionId, owner, events } = scope
  if (args.op === 'status') {
    if (args.jobId && !ID.test(args.jobId)) throw fail('INVALID_JOB', '生成任务标识不正确。')
    const matches = job => job?.kind === KIND && job.input.owner === owner && (Boolean(args.jobId) || job.sid === sessionId)
    const job = args.jobId ? await host.objectJobs.read(args.jobId) : await host.objectJobs.latest(matches)
    if (!matches(job)) throw fail('NO_JOB', '当前视频没有这项生成任务。')
    const state = job.outcome?.failed && job.outcome.uncertain ? 'unknown' : job.outcome ? job.phase : job.providerState || job.phase
    const summary = job.outcome?.summary || ({ queued: '等待处理', downloading: '正在保存成片', running: '正在生成视频' }[state] || '已提交，等待服务返回')
    return { ok: !job.outcome?.failed, jobId: job.id, state, summary, show: { kind: 'video', id: object.id, part: 'player' } }
  }
  if (args.op !== 'start' || !ID.test(args.quoteId || '') || args.confirmed !== true) throw fail('APPROVAL_REQUIRED', '请先在问题卡明确确认这次 MAGI-2 报价。')
  const quote = await readJson(join(objectFolder(host.native.base, owner), `quote-${args.quoteId}.json`))
  if (!quote || quote.owner !== owner || quote.sessionId !== sessionId || Date.now() - quote.createdAt > QUOTE_TTL) throw fail('QUOTE_EXPIRED', '这份报价已过期或不属于当前对话，请重新报价。')
  if (!approvedQuote(events, args.quoteId, quote)) throw fail('APPROVAL_REQUIRED', '请先在问题卡明确确认这次 MAGI-2 报价。')
  const id = jobKey(KIND, args.quoteId)
  if (!await host.objectJobs.read(id) && (await pricedSettings(await availableHub(host))).pricing.centsPerSecond !== quote.centsPerSecond) throw fail('PRICE_CHANGED', 'MAGI-2 的公示价格有变，请重新报价。')
  const input = { owner, objectId: object.id, quoteId: args.quoteId, ...(object.path && { project: object.path }), ...(object.draftId && { draftId: object.draftId, platform: object.platform }), ...(scope.creatorDraftId && { creatorOrigin: true, creatorDraftId: scope.creatorDraftId }) }
  const job = await host.objectJobs.start(KIND, args.quoteId, input, sessionId)
  return { ok: true, jobId: job.id, reused: Boolean(job.existing), show: { kind: 'video', id: object.id, part: 'player' }, card: { title: job.existing ? '已存在这次生成任务' : '开始生成 MAGI-2 视频', summary: '成片完成后会显示在成果区。', by: '视频工作台' } }
}

function uncertain() {
  return { failed: true, uncertain: true, title: 'MAGI-2 提交结果待核实', summary: '无法确认供应商是否已经收到任务。请先到 Sand.ai 核对本次请求，避免重复计费。' }
}

function rejected(error) {
  return { failed: true, title: 'MAGI-2 未接受任务', summary: error.message || '请检查 Sand.ai 配额、密钥或参考图。' }
}

function completed(file = '', delivered = false) {
  return {
    title: 'MAGI-2 成片已做好',
    summary: delivered ? '已回填到稿件视频卡，也可以在当前视频的成果区播放。' : '可以在当前视频的成果区播放。',
    ...(file && { file }),
    ...(delivered && { delivered: true }),
  }
}

async function deliverToDraft(host, job, file, createdAt) {
  const draftId = job?.input?.draftId || job?.input?.creatorDraftId || ''
  if (!draftId || !file) return false
  const desk = mediaDeskOrNull()
  if (typeof desk?.deliverGeneratedFilm !== 'function') return false
  try {
    const mark = file + '@' + (createdAt || '')
    const res = await desk.deliverGeneratedFilm({
      draftId,
      platform: job.input.platform,
      file,
      source: 'MAGI-2 成片',
      mark,
    })
    return Boolean(res?.delivered || res?.mediaId)
  } catch (error) {
    host?.ctx?.logger?.warn?.('video-generation: 回填稿件视频卡失败 (%s)', error?.message || error)
    return false
  }
}

export async function runGeneration(host, job) {
  if (job.child && Date.now() < job.nextPollAt) return null
  const { owner, quoteId } = job.input
  const folder = objectFolder(host.native.base, owner)
  const id = taggedVersion(job.id)
  const record = join(folder, id + '.json')
  const existing = await readJson(record)
  if (existing) {
    const suffix = VIDEO_MIMES[existing.mime] || '.mp4'
    const existingFile = join(folder, id + suffix)
    const delivered = await deliverToDraft(host, job, existingFile, existing.createdAt)
    return completed(existingFile, delivered)
  }
  const quote = await readJson(join(folder, `quote-${quoteId}.json`))
  if (!quote) throw fail('QUOTE_MISSING', '生成报价记录已丢失。')
  if (!job.child && job.postAttemptAt) return uncertain()
  if (job.child && Date.now() - job.postAttemptAt > JOB_TTL) return { failed: true, uncertain: true, title: 'MAGI-2 生成超时', summary: '服务尚未交付成片。请在 Sand.ai 检查这次任务。' }
  let hub
  try { hub = await availableHub(host) }
  catch (error) {
    if (!job.child) throw error
    job.nextPollAt = Date.now() + POLL_MS
    return null
  }
  if (!job.child) {
    if ((await pricedSettings(hub)).pricing.centsPerSecond !== quote.centsPerSecond) throw fail('PRICE_CHANGED', 'MAGI-2 的公示价格有变，请重新报价。')
    const [firstFrame, lastFrame] = await Promise.all([imageData(quote.firstFrame), imageData(quote.lastFrame)])
    const referenceImages = []
    for (const ref of quote.referenceImages) referenceImages.push(await imageData(ref))
    job.postAttemptAt = Date.now()
    await host.objectJobs.checkpoint(job)
    try {
      const receipt = await hub.submitVideo({ provider: PROVIDER, model: MODEL, prompt: quote.prompt, firstFrame, lastFrame, referenceImages, duration: quote.duration, ratio: quote.ratio, resolution: RESOLUTION, audio: quote.audio, caller: '视频工作台' })
      if (typeof receipt?.taskId === 'string' && TASK_ID.test(receipt.taskId)) job.child = receipt.taskId
    } catch (error) {
      if (!error.uncertain && ['missing-key', 'provider-unconfigured'].includes(error.code)) throw fail('MISSING_KEY', MISSING)
      if (typeof error.taskId === 'string' && TASK_ID.test(error.taskId)) job.child = error.taskId
      else if (error.requestState === 'not_submitted' || ['bad-reference', 'too-large', 'unsupported-frames', 'too-many-references'].includes(error.code) || !error.uncertain && Number.isInteger(error.status) && error.status >= 400 && error.status < 500) return rejected(error)
      else return uncertain()
    }
    if (!job.child) return uncertain()
    job.providerState = 'queued'
    job.nextPollAt = Date.now() + POLL_MS
    await host.objectJobs.checkpoint(job)
    return null
  }
  job.nextPollAt = Date.now() + POLL_MS
  await host.objectJobs.checkpoint(job)
  let state
  try { state = await hub.queryVideo({ provider: PROVIDER, taskId: job.child }) }
  catch { return null }
  job.providerState = state.status
  if (state.status === 'failed') return { failed: true, title: 'MAGI-2 生成失败', summary: state.error || 'Sand.ai 已结束本次任务。' }
  if (state.status !== 'succeeded') return null
  let video
  try { video = await hub.downloadVideo({ url: state.url }) }
  catch { job.providerState = 'downloading'; return null }
  const suffix = VIDEO_MIMES[video.mime]
  if (!suffix || !Buffer.isBuffer(video.buffer) || !video.buffer.length) throw fail('INVALID_VIDEO', '服务没有返回可播放视频。')
  const file = join(folder, id + suffix)
  const tmp = file + '.' + randomUUID()
  try { await writeFile(tmp, video.buffer, { mode: 0o600 }); await rename(tmp, file) }
  finally { await rm(tmp, { force: true }) }
  const version = { id, mime: video.mime, duration: quote.duration, createdAt: Date.now() }
  await atomic(record, version)
  await chmod(record, 0o600)
  const delivered = await deliverToDraft(host, job, file, version.createdAt)
  return completed(file, delivered)
}

export function isGeneratedVersion(id) { return typeof id === 'string' && VERSION_ID.test(id) }

export async function generatedVideo(base, object, sessionId, id) {
  if (!isGeneratedVersion(id) || object.kind === 'home' && !sessionId) return null
  const folder = objectFolder(base, ownerKey(object, sessionId))
  const version = await readJson(join(folder, id + '.json'))
  const suffix = version?.id === id && VIDEO_MIMES[version.mime]
  if (!suffix) return null
  const file = join(folder, id + suffix)
  if (!await stat(file).then(info => info.isFile() && info.size > 0, () => false)) return null
  return { ...version, file, full: true, label: 'MAGI-2 成片' }
}

export async function generatedVersions(base, object, sessionId) {
  if (object.kind === 'home' && !sessionId) return []
  const folder = objectFolder(base, ownerKey(object, sessionId))
  const files = await readdir(folder).catch(error => { if (error.code !== 'ENOENT') throw error; return [] })
  const versions = await Promise.all(files.filter(file => file.endsWith('.json') && isGeneratedVersion(basename(file, '.json'))).map(file => generatedVideo(base, object, sessionId, basename(file, '.json'))))
  return versions.filter(Boolean).sort((a, b) => a.createdAt - b.createdAt).map((version, index) => ({ ...version, label: `MAGI-2 成片 ${index + 1}` }))
}
