import { panelToolEvents } from './panel-events.js'
/**
 * The desk's own conversation: one per draft, inside the desk panel.
 * (Same module as the radar's panel.js, generalised for the desk's tools.)
 *
 * Same shape as the video workbench's panel assistant (插件开发指南 2.3):
 * the host persists each conversation as a normal session; this module only
 * remembers which sessions belong to which study (stored on the study itself),
 * resumes the latest one when the panel opens, and turns session events into
 * what the panel draws.
 *
 * Because only the person at this machine can type into this panel, every
 * turn here is the owner's. Paid collection from here never depends on the
 * cross-plugin owner heuristics used for ordinary conversations.
 */
// Host libraries load on first use, so the pure helpers below stay testable
// without a DSH runtime. The tool builders receive defineTool from the host.

const TITLE_MAX = 40
export const titleFrom = (text) => {
  const clean = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (!clean) return '新对话'
  return clean.length > TITLE_MAX ? clean.slice(0, TITLE_MAX - 1) + '…' : clean
}

/** Keep only answers to questions that were asked, with labels that exist. */
export function normalizeAnswers(questions, raw) {
  const given = Array.isArray(raw) ? raw : []
  return {
    answers: questions.map(q => {
      const found = given.find(a => a && a.id === q.id) ?? {}
      const labels = new Set(q.options.map(o => o.label))
      const selected = (Array.isArray(found.selected) ? found.selected : []).map(String).filter(l => labels.has(l)).slice(0, q.multiSelect ? labels.size : 1)
      const custom = typeof found.custom === 'string' ? found.custom.trim().slice(0, 2000) : ''
      return custom ? { id: q.id, selected: q.multiSelect ? selected : [], custom } : { id: q.id, selected }
    }),
  }
}

const SHOWN = new Set(['desk_draft', 'desk_look', 'desk_pictures', 'desk_export', 'desk_study', 'desk_week', 'skill_note', 'desk_write', 'desk_check', 'desk_plan', 'desk_origin', 'desk_breakdown', 'desk_topic', 'desk_schedule', 'image_generate', 'radar_collect'])
const HISTORICAL_STEPS = new Set(['desk_produce', 'desk_ask_upload', 'content_prepare', 'content_draft'])
const text = (content) => (Array.isArray(content) ? content : []).filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n').trim()
import { PLATFORMS as PLATFORM } from './platforms.js'

export function hasPanelMessage(events) {
  for (const event of events) {
    if (event?.type !== 'user/message' && event?.type !== 'assistant/message') continue
    if (summarizeEvents([event]).messages.some(row => row.role === 'user' || row.role === 'assistant')) return true
  }
  return false
}

export function summarizeEvents(events) {
  const messages = []
  const calls = new Map()
  let error = ''
  for (const event of panelToolEvents(events)) {
    const data = event?.data ?? {}
    if (event?.type === 'user/message' && (data.message?.source?.kind ?? data.source?.kind) === 'user') {
      // What the user typed is the first text part; reference frames and their captions follow it.
      const content = data.message?.content ?? data.content
      const parts = Array.isArray(content) ? content : []
      const images = parts.filter((p) => p?.type === 'image').length
      const t = images ? String(parts.find((p) => p?.type === 'text')?.text || '').trim() : text(content)
      if (t) messages.push({ role: 'user', text: images ? `${t}\n\n（附了参考视频的 ${images} 张画面）` : t })
    } else if (event?.type === 'assistant/message') {
      const parts = data.message?.content ?? data.content
      const thought = reasoningOf(parts)
      if (thought) messages.push({ role: 'thought', text: thought })
      const t = text(parts)
      if (t) messages.push({ role: 'assistant', text: t })
    } else if (event?.type === 'tool/call') {
      let args = {}
      try { args = typeof data.arguments === 'string' ? JSON.parse(data.arguments) : data.arguments || {} } catch {}
      calls.set(data.callId, { name: data.name, args })
      if (SHOWN.has(data.name) || HISTORICAL_STEPS.has(data.name)) messages.push({ role: 'tool', name: data.name, callId: data.callId, label: toolLabel(data.name, args), state: 'running', target: targetOf(data.name, args) })
      else if (!['ask_user', 'ask_user_question'].includes(data.name)) messages.push({ role: 'tool', aux: true, name: data.name, callId: data.callId, label: auxLabel(data.name, args), state: 'running' })
    } else if (event?.type === 'tool/result') {
      const id = data.message?.toolCallId ?? data.message?.source?.callId
      const call = calls.get(id)
      const at = messages.findIndex(m => m.role === 'tool' && m.callId === id)
      if (at < 0 || !call) continue
      let value = null
      try { value = JSON.parse(text(data.message?.content)) } catch {}
      const failed = data.message?.isError || value?.error || value?.ok === false
      messages[at] = { ...messages[at], state: failed ? 'error' : 'done', error: failed ? String(value?.error?.message || value?.error || '').slice(0, 160) : '', ...(messages[at].aux ? {} : resultOf(call, value)) }
    } else if (event?.type === 'turn/end' && data.reason?.kind === 'error') {
      error = data.reason.error?.message || '这一轮没跑完。'
      messages.push({ role: 'note', tone: 'error', text: '这一轮没跑完：' + error })
    } else if (event?.type === 'turn/end' && data.reason?.kind === 'aborted') {
      messages.push({ role: 'note', text: data.reason.reason?.kind === 'user' ? '已停止' : '这一轮被中断' })
    }
  }
  return { messages, error }
}

/** The model's reasoning for one step, trimmed to what fits in a trail line. */
function reasoningOf(content) {
  const raw = (Array.isArray(content) ? content : []).filter(p => p?.type === 'reasoning' && typeof p.text === 'string').map(p => p.text).join(' ')
  const clean = raw.replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, 600) : ''
}

/** Plain words for tools that are not the desk's own; skill names never reach the user. */
function auxLabel(name, a = {}) {
  const q = (v) => String(v ?? '').replace(/\s+/g, ' ').slice(0, 24)
  if (name === 'skill' || name === 'read_skill' || name === 'skills') return '查阅写作方法'
  if (name === 'desk_ideas' || (name === 'desk_week' && a.op === 'list')) return '翻看选题箱'
  if (name === 'radar_collect') return a.keyword ? `找参考：「${q(a.keyword)}」` : '找参考'
  if (/^radar_/.test(name)) return '查爆款雷达的资料'
  if (name === 'brain_search') return a.query ? `在大脑里查「${q(a.query)}」` : '在大脑里查资料'
  if (/^brain_/.test(name)) return '读大脑里的资料'
  if (/web_?search/.test(name)) return a.query ? `联网搜「${q(a.query)}」` : '联网搜索'
  if (/web_?fetch|fetch_url|browse/.test(name)) return '读网页'
  if (/^(read|read_file|view|cat|glob|grep|list|ls)$/.test(name)) return '翻看文件'
  if (/^(write|edit|write_file|apply_patch)$/.test(name)) return '写文件'
  if (/bash|shell|exec|run/.test(name)) return '运行命令'
  return '用工具'
}

/** Which part of the product a call touches, so the page can show exactly that part. */
export function targetOf(name, a = {}) {
  const platform = PLATFORM[a.platform] ? a.platform : ''
  if (name === 'desk_draft') return { platform, part: ['final', 'history', 'undo', 'redo'].includes(a.op) ? 'copy' : 'versions' }
  if (name === 'desk_look') return { platform, part: 'look' }
  if (name === 'desk_pictures') return { platform, part: a.role === 'page' ? 'pages' : (a.role || 'cover') }
  if (name === 'desk_export') return { platform, part: a.op === 'theme' ? 'theme' : 'ship' }
  if (name === 'desk_write') return { platform, part: 'copy' }
  if (name === 'desk_check') return { platform, part: 'check' }
  if (name === 'desk_plan') return { platform, part: 'plan' }
  if (name === 'desk_schedule' || (name === 'desk_week' && a.op === 'schedule')) return { platform, part: 'after' }
  if (name !== 'desk_produce') return null
  if (a.op === 'pictures') {
    const role = a.role || (platform === 'xiaohongshu' ? 'page' : 'cover')
    if (role === 'page') return { platform, part: 'pages' }
    const p = platform || (role === 'page' ? 'xiaohongshu' : role === 'inline' ? 'wechat' : role === 'shot' ? 'douyin' : '')
    return { platform: p, part: role }
  }
  if (a.op === 'theme') return { platform: 'wechat', part: 'theme' }
  if (a.op === 'wechat') return { platform: 'wechat', part: 'ship' }
  if (a.op === 'video') return { platform, part: 'make' }
  if (a.op === 'look' || a.op === 'styles') return { platform, part: 'look' }
  if (a.op === 'export') return { platform, part: 'ship' }
  return { platform, part: '' }
}

function toolLabel(name, a) {
  if (name === 'desk_draft') return ({ new: '新建稿件', find: '查找稿件', get: '查看稿件进度', version: '添加平台版本', history: '查看历史版本', undo: '撤回上一版', redo: '重做下一版', final: '更新定稿状态', pictures: '设置图文张数' })[a.op] || '更新稿件';
  if (name === 'desk_look') return ({ set: '选择画风', styles: '查看风格库', directions: '提供画风方向', pick: '选择画风方向', confirm: '确认整套画风' })[a.op] || '更新画风';
  if (name === 'desk_pictures') return '生成稿件配图';
  if (name === 'desk_export') return a.op === 'theme' ? '调整公众号排版' : a.op === 'wechat' ? '存到公众号草稿箱' : '导出发布包';
  if (name === 'desk_write') return `写好${PLATFORM[a.platform] || ''}版${a.note ? ` · ${String(a.note).slice(0, 20)}` : ''}`
  if (name === 'desk_check') return '和原作逐句对照'
  if (name === 'desk_schedule' || (name === 'desk_week' && a.op === 'schedule')) return '排进日历'
  if (name === 'desk_week') return ({ list: '翻看选题箱', add: '记下灵感', works: '查看作品数据', add_work: '录入作品数据', rule: '记一条写作规则' })[a.op] || '更新本周'
  if (name === 'desk_origin') return a.op === 'link' || a.op === 'obtain' ? '核对原件与出处' : '读原作的原话'
  if (name === 'desk_study') return a.op === 'save' ? '保存拆解' : a.op === 'transcript' ? '请雷达取逐字稿（1 次请求）' : a.op && a.op.startsWith('from_') ? `出选题卡${a.title ? `「${String(a.title).slice(0, 16)}」` : ''}` : '读样本资料'
  if (name === 'desk_breakdown') return a.op === 'save' ? '保存拆解' : a.op === 'transcript' ? '请雷达取逐字稿（1 次请求）' : '读样本资料'
  if (name === 'desk_topic') return `出选题卡${a.title ? `「${String(a.title).slice(0, 16)}」` : ''}`
  if (name === 'desk_ask_upload') return '请你上传原视频'
  if (name === 'skill_note') return a.op === 'write' ? '保存你的写作偏好' : '读取你的写作偏好'
  if (name === 'desk_plan') return `写好复刻方案${Array.isArray(a.shots) ? ` · ${a.shots.length} 镜` : ''}`
  if (name === 'desk_produce') {
    if (a.op === 'styles') return '看生图工作台的风格库'
    if (a.op === 'look') return `定画风：${{ source: '跟对标', library: '风格库', auto: '助手定' }[a.from] || ''}`
    if (a.op === 'pictures') return `生成${{ cover: a.platform === 'wechat' ? '头图' : '封面', page: '图文配图', inline: '正文配图', shot: '分镜画面' }[a.role] || '图片'}`
    if (a.op === 'export') return `导出${PLATFORM[a.platform] || ''}发布包`
    if (a.op === 'wechat') return '准备存到公众号草稿'
    if (a.op === 'theme') return '换公众号排版风格'
    if (a.op === 'video') return '在视频工作台建 Hypit 项目'
  }
  if (name === 'image_generate') return '生成封面'
  if (name === 'radar_collect') return `找参考：${PLATFORM[a.platform] || ''}「${String(a.keyword || '').slice(0, 20)}」`
  if (name === 'content_prepare') return `导出${PLATFORM[a.platform] || ''}发布包`
  if (name === 'content_draft') return '存到公众号草稿箱'
  return '处理当前任务'
}

function resultOf(call, v) {
  if (!v || v.error) return {}
  if (call.name === 'desk_write') return { card: 'version', platform: call.args.platform, version: v.version, words: v.words }
  if (call.name === 'desk_check' && call.args.kind === 'similarity') return { card: 'similarity', hits: v.hits?.length ?? 0, checked: v.checked ?? 0 }
  if (call.name === 'desk_check') return { card: 'check', ok: v.ok }
  if (call.name === 'desk_export' && call.args.op === 'package' || call.name === 'content_prepare' || (call.name === 'desk_produce' && call.args.op === 'export')) return { card: 'package', directory: v.directory || '', platform: v.platform }
  return {}
}

/** Start a panel turn: the user's message goes into the study's session. */
/**
 * Start a panel turn. `parts` may add pictures and captions after the message:
 *   [{ type: 'text', text }, { type: 'image', mediaType: 'image/jpeg', data: Buffer }]
 * Pictures go through the host's attachment store, so the conversation model sees them
 * (a text-only model gets a placeholder from the host instead).
 */
export async function sendTurn(chat, message, sessions, parts = [], attachments) {
  const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
  let content = [{ type: 'text', text: message }]
  if (parts.length) {
    if (!attachments?.saveImages) throw Object.assign(new Error('这个版本的 DSH 不能在面板对话里发图片。'), { code: 'NO_ATTACHMENTS' })
    const images = parts.filter((p) => p.type === 'image')
    const refs = images.length ? await attachments.saveImages(images.map((p) => ({ mediaType: p.mediaType, data: p.data }))) : []
    let k = 0
    content = [...content, ...parts.map((p) => (p.type === 'image' ? { type: 'image', attachment: refs[k++] } : { type: 'text', text: String(p.text || '') }))]
  }
  await chat.agent.runMaintenance(async activity => {
    activity.throwIfAborted()
    chat.agent.followup(createUserMessage({ content, source: { kind: 'user' } }))
    if (!(await sessions.flush(chat.agent.session))) throw new Error('这一句没有写进会话。')
  })
}

export { createSkillNoteTool } from './skill-note-tool.js'
