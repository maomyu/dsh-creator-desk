import { panelToolEvents } from './panel-events.js'
/**
 * The panel agent has no approval UI: under the host default (`workspace-write`
 * + `ask`) every escalation would fail closed. Pin its permission explicitly.
 * `full` = danger-full-access + never (no prompts); `workspace` = writes
 * confined to the project, escalations refused instead of hanging.
 */
export function grantAccess(session, access = 'full') {
  if (!session?.append) return false
  const full = access !== 'workspace'
  try {
    session.append('permission/preset', { preset: full ? 'danger-full-access' : 'workspace-write' })
    session.append('sandbox/mode', { mode: full ? 'danger-full-access' : 'workspace-write' })
    session.append('approval/policy', { policy: 'never' })
    return true
  } catch {
    return false
  }
}

/**
 * Hold an `ask_user_question` request until the panel answers it. Resolves
 * with the host's answer shape; rejects when the turn is aborted.
 */
export function askInPanel(chat, request) {
  const questions = (request?.questions ?? []).map(question => ({
    id: String(question.id ?? ''),
    question: String(question.question ?? ''),
    header: question.header ? String(question.header) : '',
    detail: question.detail ? String(question.detail) : '',
    multiSelect: question.multiSelect === true,
    options: (question.options ?? []).map(option => ({
      label: String(option.label ?? ''),
      description: option.description ? String(option.description) : '',
    })),
  }))
  return new Promise((resolve, reject) => {
    const signal = request?.signal
    const settle = fn => value => {
      if (chat.question?.token !== token) return
      chat.question = null
      signal?.removeEventListener?.('abort', onAbort)
      fn(value)
    }
    const token = Symbol('question')
    const onAbort = () => settle(reject)(signal.reason ?? new Error('aborted'))
    chat.question = { token, questions, resolve: settle(resolve), reject: settle(reject) }
    if (signal?.aborted) onAbort()
    else signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

/** Text the model receives after the panel answers (or fails to). */
export function describeAnswers(questions, result) {
  const lines = result.answers.map(answer => {
    const asked = questions.find(item => item.id === answer.id)
    const picked = answer.custom ? `自定义：${answer.custom}` : answer.selected.length ? answer.selected.join('、') : '（用户跳过）'
    return `- ${asked?.question ?? answer.id} → ${picked}`
  })
  return `用户的回答：\n${lines.join('\n')}`
}

/** Keep only answers for asked questions, in the host's answer shape. */
export function normalizeAnswers(questions, raw) {
  const given = Array.isArray(raw) ? raw : []
  return {
    answers: questions.map(question => {
      const found = given.find(item => item && item.id === question.id) ?? {}
      const labels = new Set(question.options.map(option => option.label))
      const selected = (Array.isArray(found.selected) ? found.selected : [])
        .map(String)
        .filter(label => labels.has(label))
        .slice(0, question.multiSelect ? labels.size : 1)
      const custom = typeof found.custom === 'string' ? found.custom.trim().slice(0, 2000) : ''
      return custom ? { id: question.id, selected: question.multiSelect ? selected : [], custom } : { id: question.id, selected }
    }),
  }
}

function toolDetail(name, rawArgs) {
  let args = rawArgs
  if (typeof args === 'string') {
    try { args = JSON.parse(args) } catch { return '' }
  }
  if (!args || typeof args !== 'object') return ''
  const pick = args.description ?? args.file_path ?? args.path ?? args.pattern ?? args.source ?? args.run ?? args.name ?? args.command ?? ''
  return String(pick).replace(/\s+/g, ' ').slice(0, 80)
}

/** Turn raw agent events into what the panel renders. */
export function summarizeEvents(events) {
  const messages = []
  let error = ''
  let stopped = false
  for (const event of panelToolEvents(events)) {
    const data = event?.data ?? {}
    if (event?.type === 'user/message' && data.source?.kind === 'user') {
      const text = textOf(data)
      if (text) messages.push({ role: 'user', text })
    } else if (event?.type === 'assistant/message') {
      const text = textOf(data)
      if (text) messages.push({ role: 'assistant', text })
    } else if (event?.type === 'tool/call') {
      const name = typeof data.name === 'string' ? data.name : 'tool'
      messages.push({ role: 'tool', text: name, detail: toolDetail(name, data.arguments) })
    } else if (event?.type === 'turn/end' && data.reason?.kind === 'error') {
      error = data.reason.error?.message || '这一轮调用失败。'
      messages.push({ role: 'note', text: '这一轮没跑完：' + error, tone: 'error' })
    } else if (event?.type === 'turn/end' && data.reason?.kind === 'aborted') {
      stopped = true
      messages.push({ role: 'note', text: data.reason.reason?.kind === 'user' ? '已停止' : '这一轮被中断' })
    }
  }
  return { messages, error, stopped, types: [...new Set(events.map(event => event?.type).filter(Boolean))] }
}

function textOf(data) {
  if (typeof data.text === 'string' && data.text.trim()) return data.text.trim()
  const parts = Array.isArray(data.content) ? data.content
    : Array.isArray(data.message?.content) ? data.message.content
      : []
  const text = parts.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
  return text.trim()
}
