import { panelToolEvents } from './panel-events.js'
/**
 * 声音工作台面板里的对话：每个配音工程一段，另有一段「工作台」对话用于新建工程。
 * (Same module as 自媒体工作台's panel.js, with the voice tool's labels.)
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
import { randomUUID } from 'node:crypto'

const TITLE_MAX = 40
export const titleFrom = (text) => {
  const clean = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (!clean) return '新对话'
  return clean.length > TITLE_MAX ? clean.slice(0, TITLE_MAX - 1) + '…' : clean
}

/** `ask_user` answered by the desk panel instead of the host's own card. */
export function createQuestionTool(defineTool, chat) {
  return defineTool({
    name: 'ask_user',
    description: '在声音工作台面板里向用户提一到三个选择题并等待回答。需要用户拍板（用哪个音色、要不要现在生成、按多少字计费）时使用。每题 2–8 个选项；推荐的放第一个；description 写清后果，例如要配多少字。',
    parameters: {
      questions: {
        type: 'array',
        required: true,
        description: '要问的问题，通常 1 个，最多 3 个。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true, description: '稳定 id，会在回答里带回。' },
            question: { type: 'string', required: true, description: '问题本身，一句话。' },
            options: {
              type: 'array',
              description: '选项。',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  label: { type: 'string', required: true, description: '选项文字，短。' },
                  description: { type: 'string', description: '一句话说明后果或取舍。' },
                },
              },
            },
            multi_select: { type: 'boolean', description: '是否可多选（例如勾选关键词）。' },
          },
        },
      },
    },
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: String(v ?? '') }] },
    async execute(args, exec) {
      const questions = (Array.isArray(args?.questions) ? args.questions : []).slice(0, 3).map((q, i) => ({
        id: String(q?.id || `q${i + 1}`).slice(0, 40),
        question: String(q?.question ?? '').slice(0, 300),
        multiSelect: q?.multi_select === true,
        options: (Array.isArray(q?.options) ? q.options : []).slice(0, 8).map(o => ({
          label: String(o?.label ?? '').slice(0, 60),
          description: o?.description ? String(o.description).slice(0, 200) : '',
        })).filter(o => o.label),
      })).filter(q => q.question)
      if (!questions.length) return '没有可问的问题：questions 不能为空。'
      try {
        const result = await ask(chat, questions, exec?.signal)
        return describeAnswers(questions, result)
      } catch (error) {
        return `用户没有回答（${error?.message ?? '已中断'}）。不要假设答案，停下来说明你在等什么。`
      }
    },
  })
}

function ask(chat, questions, signal) {
  return new Promise((resolve, reject) => {
    const token = Symbol('question')
    const settle = fn => value => {
      if (chat.question?.token !== token) return
      chat.question = null
      signal?.removeEventListener?.('abort', onAbort)
      fn(value)
    }
    const onAbort = () => settle(reject)(signal.reason ?? new Error('已中断'))
    // Every card gets its own id; the panel must send it back with the answer,
    // so a late poll from another project can never confirm this one.
    chat.question = { token, id: randomUUID(), questions, resolve: settle(resolve), reject: settle(reject) }
    if (signal?.aborted) onAbort()
    else signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

export function describeAnswers(questions, result) {
  return '用户的回答：\n' + result.answers.map(answer => {
    const asked = questions.find(q => q.id === answer.id)
    const picked = answer.custom ? `自己写的：${answer.custom}` : answer.selected.length ? answer.selected.join('、') : '（跳过）'
    return `- ${asked?.question ?? answer.id} → ${picked}`
  }).join('\n')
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

const SHOWN = new Set(['voice_narrate', 'voice_separate', 'voice_clone'])
const HISTORICAL_PROJECT_TOOL = 'voice_workbench'
const text = (content) => (Array.isArray(content) ? content : []).filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n').trim()

export function summarizeEvents(events) {
  const messages = []
  const calls = new Map()
  let error = ''
  for (const event of panelToolEvents(events)) {
    const data = event?.data ?? {}
    if (event?.type === 'user/message' && (data.message?.source?.kind ?? data.source?.kind) === 'user') {
      const t = text(data.message?.content ?? data.content)
      if (t) messages.push({ role: 'user', text: t })
    } else if (event?.type === 'assistant/message') {
      const t = text(data.message?.content ?? data.content)
      if (t) messages.push({ role: 'assistant', text: t })
    } else if (event?.type === 'tool/call') {
      let args = {}
      try { args = typeof data.arguments === 'string' ? JSON.parse(data.arguments) : data.arguments || {} } catch {}
      calls.set(data.callId, { name: data.name, args })
      if ((SHOWN.has(data.name) || data.name === HISTORICAL_PROJECT_TOOL) && !['list', 'inspect', 'query', 'voices', 'state', 'quote'].includes(args.op)) messages.push({ role: 'tool', name: data.name, callId: data.callId, label: toolLabel(args, data.name), state: 'running', target: { op: args.op, projectId: args.projectId || '' } })
    } else if (event?.type === 'tool/result') {
      const id = data.message?.toolCallId ?? data.message?.source?.callId
      const call = calls.get(id)
      const at = messages.findIndex(m => m.role === 'tool' && m.callId === id)
      if (at < 0 || !call) continue
      let value = null
      try { value = JSON.parse(text(data.message?.content)) } catch {}
      const failed = data.message?.isError || value?.error && value?.ok === false || value?.ok === false
      messages[at] = { ...messages[at], state: failed ? 'error' : 'done', error: failed ? (value?.error?.message || value?.error || '') : '', ...resultOf(call, value) }
    } else if (event?.type === 'turn/end' && data.reason?.kind === 'error') {
      error = data.reason.error?.message || '这一轮没跑完。'
      messages.push({ role: 'note', tone: 'error', text: '这一轮没跑完：' + error })
    } else if (event?.type === 'turn/end' && data.reason?.kind === 'aborted') {
      messages.push({ role: 'note', text: data.reason.reason?.kind === 'user' ? '已停止' : '这一轮被中断' })
    }
  }
  return { messages, error }
}

function toolLabel(a, name) {
  if (name === 'voice_narrate') return '提交新旁白';
  if (name === 'voice_separate') return ({ start: '分离人声和伴奏', import: '导入已分离人声', cancel: '停止分轨' })[a.op] || '查看分轨';
  if (name === 'voice_clone') return ({ import: '核验并导入私有音色', sample: '截取声音样本', consent: '记录声音授权', create: '建立私有音色', ab: '制作等响度声音对比' })[a.op] || '查看私有音色';
  return {
    create: '建好配音工程', edit: a.settings ? '调整配音参数' : '修改段落文字', 'voice-save': '收藏音色',
    generate: `提交配音${Array.isArray(a.segmentIds) ? ` · ${a.segmentIds.length} 段` : ''}`, recover: '核对任务', cancel: '取消排队', export: '导出分段音频',
  }[a.op] || '声音工作台'
}

function resultOf(call, v) {
  if (!v || v.ok === false) return {}
  if (call.name === 'voice_narrate' && call.args.op === 'start') return { projectId: v.projectId, target: { op: 'create', projectId: v.projectId } }
  if (call.args.op === 'create') return { projectId: v.projectId, target: { op: 'create', projectId: v.projectId } }
  if (call.args.op === 'export') return { path: v.path || '' }
  if (call.args.op === 'generate') return { jobs: Array.isArray(v.jobs) ? v.jobs.length : 0 }
  return {}
}

/** Start a panel turn: the user's message goes into the study's session. */
export async function sendTurn(chat, message, sessions) {
  const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
  await chat.agent.runMaintenance(async activity => {
    activity.throwIfAborted()
    chat.agent.followup(createUserMessage({ content: [{ type: 'text', text: message }], source: { kind: 'user' } }))
    if (!(await sessions.flush(chat.agent.session))) throw new Error('这一句没有写进会话。')
  })
}
