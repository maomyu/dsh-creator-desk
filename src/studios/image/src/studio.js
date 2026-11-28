/**
 * Style studio: shape image styles by conversation.
 *
 * One studio thread per style draft. Each user turn goes to DSH's current
 * default model (one-shot `llm.prepareCall`, no DSH session is created) with
 * the current draft, the library's categories and, when extracting from
 * images, the images themselves. The model answers with a short reply plus a
 * complete revised draft in a fenced JSON block; the studio keeps the draft
 * and its revision history. Nothing touches ~/.agents/skills until the user
 * saves, and saving goes through the same saveStyle() the tools use.
 */
import { randomUUID } from 'node:crypto'
import { lastJsonBlock } from './model.js'
import { PROVIDER_IDS, RATIOS } from './styles-lib.js'

export const MAX_TURNS = 40
const MAX_REPLY_TOKENS = 4000
const TIMEOUT_MS = 120_000
const MAX_STUDIO_IMAGES = 4

export const EMPTY_DRAFT = Object.freeze({
  title: '',
  category: '',
  tags: [],
  summary: '',
  prompt: '',
  negative: '',
  ratio: '',
  prefer: [],
})

const SYSTEM = `你是生图工作台里的「风格设计师」。用户在和你一起打磨一个可复用的图片风格；风格最终会保存为一个技能，被 Seedream / MiniMax / Qwen 这些文生图模型在任何内容上反复调用。

你的工作：
1. 根据用户这一句话，修改当前风格草稿。只改用户要改的地方，其余保持。
2. 用一两句中文告诉用户你改了什么、为什么；必要时最多追问一个问题。不要客套，不要复述整份草稿。
3. 在回复末尾，用一个 \`\`\`json 代码块给出**完整的**新草稿。

草稿字段：
- title：2–6 个字的中文风格名。
- category：一个分类名（2–6 个字）。优先沿用「现有分类」里最贴切的一个；都不合适才新起一个。用户说「归到 X」「分类改成 X」就照做。
- tags：2–5 个搜索标签，用途 + 气质 + 媒介。
- summary：一句话，适合什么、不适合什么。
- prompt：**只写风格，不写具体内容**，必须包含 {subject} 占位（代表每次要画的内容）。写成生图模型能直接理解的中文描述：媒介/质感、构图、光线、色彩、排版字体、细节程度。60–160 字。
- negative：这个风格最容易出现的坏味道，逗号分隔，3–8 项。
- ratio：默认画幅，只能是 ${RATIOS.join(' / ')} 之一，或空字符串。
- prefer：偏好模型，取自 ${PROVIDER_IDS.join(' / ')}，按优先级排列；含中文标题/版式文字时把 qwen 放前面，摄影质感类放 seedream；不确定就给空数组。

提炼图片风格时：只描述能复用的风格特征（色彩、光线、质感、构图、字体气质、细节密度），忽略画面里具体的物体、人物和文字内容。

JSON 必须合法，字段齐全，不要加注释。`

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function list(value, max, each) {
  return Array.isArray(value) ? value.map(item => text(item, each)).filter(Boolean).slice(0, max) : []
}

/** Normalise a model-proposed draft onto the previous one; bad fields keep the old value. */
export function mergeDraft(previous, proposed) {
  const base = { ...EMPTY_DRAFT, ...(previous || {}) }
  if (!proposed || typeof proposed !== 'object') return base
  const next = { ...base }
  const title = text(proposed.title, 40)
  if (title) next.title = title
  if (typeof proposed.category === 'string') next.category = text(proposed.category, 16)
  if (Array.isArray(proposed.tags)) next.tags = list(proposed.tags, 8, 16)
  if (typeof proposed.summary === 'string') next.summary = text(proposed.summary, 160)
  const prompt = text(proposed.prompt, 2000)
  if (prompt) next.prompt = prompt.includes('{subject}') ? prompt : `{subject}，${prompt}`
  if (typeof proposed.negative === 'string') next.negative = text(proposed.negative, 600)
  if (typeof proposed.ratio === 'string') {
    const ratio = proposed.ratio.trim().replace(/[：x×/]/gu, ':')
    next.ratio = RATIOS.includes(ratio) ? ratio : ''
  }
  if (Array.isArray(proposed.prefer)) next.prefer = list(proposed.prefer, 3, 16).filter(id => PROVIDER_IDS.includes(id))
  return next
}

/** Split a model reply into the user-facing message and the JSON draft. */
export function parseReply(raw) {
  const { message, value } = lastJsonBlock(raw)
  return { message, draft: value }
}

/** Fields that changed between two drafts, for the "what changed" chips. */
export function diffDraft(before, after) {
  const changed = []
  for (const key of Object.keys(EMPTY_DRAFT)) {
    const a = JSON.stringify(before?.[key] ?? EMPTY_DRAFT[key])
    const b = JSON.stringify(after?.[key] ?? EMPTY_DRAFT[key])
    if (a !== b) changed.push(key)
  }
  return changed
}

function draftFromStyle(style) {
  return mergeDraft(EMPTY_DRAFT, {
    title: style.title,
    category: style.category || '',
    tags: style.tags,
    summary: style.summary,
    prompt: style.prompt,
    negative: style.negative,
    ratio: style.ratio,
    prefer: style.prefer,
  })
}

export class StyleStudio {
  /**
   * @param {object} deps
   * @param {(request: object) => Promise<string>} deps.callModel - one-shot DSH model call
   * @param {() => object} deps.state - plugin state (threads live in state.studio)
   * @param {() => Promise<void>} deps.save
   * @param {import('./styles-lib.js').StyleLibrary} deps.styles
   * @param {object} [deps.logger]
   */
  constructor(deps) {
    this.deps = deps
    this.inflight = new Map()
  }

  get threads() {
    const state = this.deps.state()
    if (!Array.isArray(state.studio)) state.studio = []
    return state.studio
  }

  thread(id) {
    return this.threads.find(item => item.id === id) || null
  }

  publicThread(thread) {
    if (!thread) return null
    return {
      id: thread.id,
      mode: thread.mode,
      baseStyle: thread.baseStyle || null,
      draft: thread.draft,
      revisions: thread.revisions.length,
      messages: thread.messages,
      sourceAssetIds: thread.sourceAssetIds || [],
      busy: this.inflight.has(thread.id),
      savedAs: thread.savedAs || null,
      updatedAt: thread.updatedAt,
    }
  }

  /** Start a thread: blank, editing an existing style, or extracting from images. */
  async open({ mode = 'create', styleName = '', assetIds = [], cwd = '' } = {}) {
    let draft = { ...EMPTY_DRAFT }
    let baseStyle = null
    if (mode === 'edit') {
      const style = await this.deps.styles.get(styleName, cwd)
      if (!style) throw Object.assign(new Error('这个风格已经不存在了。'), { code: 'not-found' })
      draft = draftFromStyle(style)
      baseStyle = { name: style.name, title: style.title, version: style.version }
    }
    const thread = {
      id: 'studio-' + randomUUID(),
      mode: mode === 'edit' || mode === 'extract' ? mode : 'create',
      baseStyle,
      draft,
      revisions: [],
      messages: [],
      sourceAssetIds: mode === 'extract' ? assetIds.slice(0, MAX_STUDIO_IMAGES) : [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    this.threads.unshift(thread)
    // Keep a bounded history of drafts.
    this.threads.splice(12)
    await this.deps.save()
    return thread
  }

  async categories(cwd = '') {
    const { styles } = await this.deps.styles.scan(cwd)
    const counts = new Map()
    for (const style of styles) if (style.category) counts.set(style.category, (counts.get(style.category) || 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }))
  }

  /** Undo the last draft change made in this thread. */
  async undo(threadId) {
    const thread = this.thread(threadId)
    if (!thread || !thread.revisions.length) return thread
    thread.draft = thread.revisions.pop()
    thread.messages.push({ role: 'system', text: '已撤回上一次修改。', at: Date.now() })
    thread.updatedAt = Date.now()
    await this.deps.save()
    return thread
  }

  /** Apply a direct edit from the form (no model call). */
  async patch(threadId, fields) {
    const thread = this.thread(threadId)
    if (!thread) throw Object.assign(new Error('这份草稿已经不存在了。'), { code: 'not-found' })
    const next = mergeDraft(thread.draft, { ...thread.draft, ...fields })
    if (diffDraft(thread.draft, next).length) {
      thread.revisions.push(thread.draft)
      thread.revisions.splice(0, Math.max(0, thread.revisions.length - 30))
      thread.draft = next
      thread.updatedAt = Date.now()
      await this.deps.save()
    }
    return thread
  }

  /**
   * One conversational turn. `images` are data URLs of the source images for
   * extraction (sent only on the first turn of an extract thread, or when the
   * user explicitly attaches them).
   */
  async say(threadId, message, options = {}) {
    return (await this.begin(threadId, message, options)).done
  }

  /**
   * Validate and record the user's turn synchronously, then answer in the
   * background. Returns `{ thread, done }`: callers that render progress
   * (the panel) return right away; callers that want the result await `done`.
   */
  async begin(threadId, message, { images = [], cwd = '', signal } = {}) {
    const thread = this.thread(threadId)
    if (!thread) throw Object.assign(new Error('这份草稿已经不存在了。'), { code: 'not-found' })
    const userText = String(message || '').trim().slice(0, 2000)
    if (!userText && !images.length) throw Object.assign(new Error('先说一句想要什么样的风格。'), { code: 'empty' })
    if (this.inflight.has(thread.id)) throw Object.assign(new Error('上一句还在处理。'), { code: 'busy' })
    if (thread.messages.filter(item => item.role === 'user').length >= MAX_TURNS) {
      throw Object.assign(new Error('这份草稿对话太长了；先保存，再从风格库里「对话修改」开一轮新的。'), { code: 'too-long' })
    }
    thread.messages.push({ role: 'user', text: userText || '提炼这些图的风格', images: images.length, at: Date.now() })
    thread.updatedAt = Date.now()
    const job = this.respond(thread, userText, images, cwd, signal)
      .finally(() => this.inflight.delete(thread.id))
    this.inflight.set(thread.id, job)
    return { thread, done: job }
  }

  async respond(thread, userText, images, cwd, signal) {
    let reply
    try {
      reply = await this.callModel(thread, userText, images, cwd, signal)
    } catch (error) {
      thread.messages.push({ role: 'assistant', text: `没能完成：${error?.message || error}`, error: true, at: Date.now() })
      thread.updatedAt = Date.now()
      await this.deps.save()
      return thread
    }
    const { message, draft } = parseReply(reply)
    const before = thread.draft
    const after = draft ? mergeDraft(before, draft) : before
    const changed = diffDraft(before, after)
    if (changed.length) {
      thread.revisions.push(before)
      thread.revisions.splice(0, Math.max(0, thread.revisions.length - 30))
      thread.draft = after
    }
    thread.messages.push({
      role: 'assistant',
      text: message || (changed.length ? '已更新草稿。' : '这次没有改动草稿。'),
      changed,
      at: Date.now(),
    })
    thread.updatedAt = Date.now()
    await this.deps.save()
    return thread
  }

  async callModel(thread, userText, images, cwd, signal) {
    const categories = await this.categories(cwd)
    const context = [
      `模式：${thread.mode === 'edit' ? `修改已有风格「${thread.baseStyle?.title}」` : thread.mode === 'extract' ? '从图片提炼风格' : '新建风格'}`,
      `现有分类：${categories.length ? categories.map(item => `${item.name}(${item.count})`).join('、') : '（还没有分类）'}`,
      '当前草稿：',
      '```json',
      JSON.stringify(thread.draft, null, 2),
      '```',
    ].join('\n')

    // Short rolling history keeps the model on track without resending everything.
    const history = []
    for (const item of thread.messages.slice(-9, -1)) {
      if (item.role === 'user') history.push(`用户：${item.text}`)
      else if (item.role === 'assistant' && !item.error) history.push(`你：${item.text}`)
    }

    const content = [{
      type: 'text',
      text: [
        context,
        history.length ? `\n最近的对话：\n${history.join('\n')}` : '',
        `\n用户这一句：${userText || '请从附带的图片里提炼一个可复用的风格。'}`,
      ].join('\n'),
    }]

    return await this.deps.callModel({
      system: SYSTEM,
      text: content[0].text,
      images: images.slice(0, MAX_STUDIO_IMAGES),
      purpose: 'image-style-studio',
      maxTokens: MAX_REPLY_TOKENS,
      timeoutMs: TIMEOUT_MS,
      signal,
    })
  }

  async discard(threadId) {
    const index = this.threads.findIndex(item => item.id === threadId)
    if (index >= 0) this.threads.splice(index, 1)
    await this.deps.save()
  }
}
