import { panelToolEvents } from './panel-events.js'

const prefix = 'dsh-wb:v1:worker:'
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const worker = new RegExp(`^${prefix}(?:(creator|video|voice|image):)?${uuid}$`, 'i')
const legacyKey = new RegExp(`^(?:${uuid}|[0-9a-f]{64})$`, 'i')
const workbenches = { creator: '自媒体工作台', video: '视频工作台', voice: '声音工作台', image: '生图工作台' }
const secretKey = /(?:^|[-_.])(?:key|token|secret|signature|sig|password|authorization|credential)(?:$|[-_.])|(?:access|refresh)token|apikey|x-amz|x-goog/iu
const videoOps = {
  reference: '读取原片镜头', analysis: '保存逐镜分析', cut: '生成剪辑版', prepare: '准备视频制作',
  quote: '核对制作报价', build: '制作成片', render: '渲染视频', import: '导入原片',
  status: '查询视频进度', assets: '检查素材', check: '检查制作文件', edit: '调整视频剪辑',
  start: '启动视频制作', craft: '编排镜头', get: '读取文稿',
}
const otherTools = { ask_user_question: '请用户决定', skill: '读取制作技能', video_generate: '生成视频', bash: '运行本地命令' }

export function workerRequestId(from, id) {
  return prefix + (Object.hasOwn(workbenches, from) ? `${from}:` : '') + id
}

/** Human-visible text from the admitted input. Keep the brief and captions, never raw secrets. */
export function readableWorkerText(value) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/https?:\/\/[^\s<>"“”。，；]+/gu, match => {
      try {
        const url = new URL(match)
        const privateKeys = [...url.searchParams.keys()].filter(key => secretKey.test(key))
        if (!url.username && !url.password && !privateKeys.length) return match
        url.username = ''; url.password = ''
        for (const key of privateKeys) url.searchParams.delete(key)
        return url.href
      } catch { return match }
    })
    .replace(/\bBearer\s+[\w./+=:-]+/giu, 'Bearer [已隐去]')
    .replace(/(["']?\b(?:api[-_ ]?key|[\w-]*token|secret|password|authorization|signature)["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,"'，。；}]+)/giu, '$1[已隐去]')
    .replace(/data:[\w/+.-]+;base64,[\w+/=]+/giu, '[附件]')
    .replace(/(?:notes|productions)\/remake\/[a-f0-9-]{32,64}\//giu, match => match.startsWith('notes') ? '本次分析记录/' : '本次制作记录/')
    .replace(/(^|[\s'"(（])\/(?:Users|home|private\/var|var|tmp)\/[^\r\n"'<>，。；）)]+/gmu, '$1[本机文件]')
    .replace(/\bdsh-wb:v1:[\w:-]+|\b(?:draft|job|quote|session)-[a-z0-9-]{6,}\b|\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b|\b[a-f0-9]{64}\b/giu, '[内部编号]')
    .trim()
}

export function workerDispatch(content, requestId) {
  const match = typeof requestId === 'string' && worker.exec(requestId)
  if (!match || !Array.isArray(content)) return null
  const body = content.filter(part => part?.type === 'text').map(part => part.text).join('\n')
  const source = match[1]?.toLowerCase() || (/这是自媒体工作台交过来的|这条视频来自自媒体工作台|用户在自媒体工作台|(?:notes|productions)\/remake\//u.test(body) ? 'creator' : 'video')
  return {
    from: workbenches[source],
    to: workbenches.video,
    text: readableWorkerText(body),
    attachmentCount: content.filter(part => part?.type === 'image' || part?.type === 'file').length,
  }
}

function toolArguments(raw) {
  if (typeof raw === 'string') { try { return JSON.parse(raw) || {} } catch { return {} } }
  return raw && typeof raw === 'object' ? raw : {}
}

export function workerToolLabel(name, args) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_-]{0,70}$/u.test(name ?? '')) return '工作台任务'
  if (name === 'video_generate' && args?.op === 'start') return '提交视频生成'
  if ((name.startsWith('video_') || name === 'wanggan_studio') && Object.hasOwn(videoOps, args?.op)) return videoOps[args.op]
  return Object.hasOwn(otherTools, name) ? otherTools[name] : name
}

function textParts(content) {
  return Array.isArray(content) ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n') : ''
}

function toolResult(message, label) {
  const text = textParts(message?.content)
  let result
  try { result = JSON.parse(text) } catch { /* Structured tool output is optional. */ }
  const failure = message?.isError || result?.error || result?.ok === false
  const detail = failure
    ? result?.error?.message || (typeof result?.error === 'string' ? result.error : '') || (!result && text)
    : result?.card?.summary || result?.summary || result?.card?.title
  const summary = readableWorkerText(detail).slice(0, 500)
  return { kind: failure ? 'failed' : 'result', text: `${label}${failure ? '未完成' : '已返回结果'}${summary ? ' · ' + summary : ''}` }
}

/** Project one submission from the native log. A reused conversation can carry unrelated turns. */
export function workerActivity(events, { requestId, runKey } = {}) {
  if (requestId ? typeof requestId !== 'string' || !worker.test(requestId) : typeof runKey !== 'string' || !legacyKey.test(runKey)) return null
  const markers = requestId ? [] : [`notes/remake/${runKey}/analysis.json`, `productions/remake/${runKey}/workbench.json`]
  let start = -1
  let dispatch
  for (let index = events.length - 1; index >= 0; index--) {
    const entry = events[index]
    const data = entry?.data
    if (entry?.type !== 'user/message' || data?.source?.kind !== 'user') continue
    const rpcId = data.source.rpcId
    const matched = requestId ? rpcId === requestId : markers.some(marker => textParts(data.content).includes(marker))
    if (!matched) continue
    dispatch = workerDispatch(data.content, rpcId)
    if (dispatch) { start = index; break }
  }
  if (start < 0) return null

  const next = events.findIndex((event, index) => index > start && event.type === 'user/message' && event.data?.source?.kind === 'user')
  const entries = [{ kind: 'received', text: '视频工作台已收到任务' }]
  const calls = new Map()
  for (const event of panelToolEvents(events.slice(start + 1, next < 0 ? undefined : next))) {
    const data = event.data ?? {}
    if (event.type === 'turn/start') entries.push({ kind: 'running', text: '视频工作台开始处理' })
    if (event.type === 'tool/call' && !calls.has(data.callId)) {
      const label = workerToolLabel(data.name, toolArguments(data.arguments))
      calls.set(data.callId, label)
      entries.push({ kind: 'tool', text: `${label}开始` })
    }
    if (event.type === 'tool/result' && calls.has(data.message?.toolCallId)) entries.push(toolResult(data.message, calls.get(data.message.toolCallId)))
    if (event.type === 'assistant/message') {
      const text = readableWorkerText(textParts(data.content || data.message?.content))
      if (text) entries.push({ kind: 'assistant', text })
    }
    if (event.type === 'turn/end') {
      const reason = data.reason
      if (reason?.kind === 'completed') entries.push({ kind: 'done', text: '本轮处理结束' })
      if (reason?.kind === 'aborted') entries.push({ kind: 'stopped', text: '本轮处理已停止' })
      if (reason?.kind === 'error') entries.push({ kind: 'failed', text: readableWorkerText(reason.error?.message) || '本轮处理失败' })
      break
    }
  }
  return { dispatch, events: entries }
}
