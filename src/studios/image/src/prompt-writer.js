/**
 * Prompt writer: turn what the user typed in the workbench into a detailed
 * image prompt before anything is generated, the same way a project
 * conversation's agent expands a request. The user reviews (and can edit or
 * ask to revise) the prompt; only then does generation start.
 *
 * Division of labour with styles: the writer describes the *content* —
 * subject, composition, scene, light, text to render. The chosen style is
 * appended by the engine as before, so the writer is told what the style
 * already covers and does not repeat or contradict it.
 */
import { lastJsonBlock } from './model.js'

const MAX_PROMPT = 1500

const SYSTEM = `你是生图工作台里的「提示词编辑」。用户用几句话描述想要的画面，你把它扩写成一段可以直接交给文生图模型（Seedream / MiniMax / Qwen-Image）的中文提示词，然后由用户确认再生成。

写法：
- 只写**画面内容**：主体是什么、在做什么、在哪里、构图与景别、前中后景、光线与时间、氛围；有文字要出现在画面里时，用「」写出原文、位置和字号层级。
- 保留用户写明的每一个要求，不要擅自改掉；用户没说的地方用合理、具体的细节补全，但不要编造品牌名、人名、数据。
- 如果给了「风格」，风格会自动接在你的提示词后面：**不要**重复风格里已经写的媒介、色调、字体、质感，也不要写与它冲突的风格词。
- 如果是「局部修改」，只写要改的地方和要保持不变的地方，一两句即可，不要重新描述整张图。
- 80–220 字，一段话，不分点，不要加「提示词：」这种前缀。

回复格式：先用一句话说明你补了什么（给用户看），再用一个 \`\`\`json 代码块给出 {"prompt": "……"}。`

/**
 * @param {object} deps
 * @param {(request: object) => Promise<string>} deps.callModel
 */
export class PromptWriter {
  constructor(deps) {
    this.deps = deps
  }

  /**
   * @param {object} input
   * @param {string} input.text - what the user typed
   * @param {object|null} [input.style] - { title, prompt, negative }
   * @param {object|null} [input.edit] - { label } when this is a local edit
   * @param {number} [input.referenceCount]
   * @param {string} [input.previous] - the current draft prompt, when revising
   * @param {string} [input.feedback] - the user's revision request
   * @param {AbortSignal} [input.signal]
   * @returns {Promise<{ prompt: string, note: string }>}
   */
  async write({ text, style = null, edit = null, referenceCount = 0, previous = '', feedback = '', signal }) {
    const request = String(text || '').trim()
    if (!request) throw Object.assign(new Error('先写一句你想做的画面。'), { code: 'empty-prompt' })
    const lines = [`用户的描述：${request}`]
    if (edit) lines.push(`这是对已选成片「${edit.label}」的局部修改。`)
    if (referenceCount) lines.push(`用户附了 ${referenceCount} 张参考图（模型会一起收到）；提示词里可以说「参考图中的……」。`)
    if (style) {
      lines.push(`风格「${style.title}」会自动追加在后面，它已经包含：${String(style.prompt || '').replaceAll('{subject}', '（画面内容）')}`)
      if (style.negative) lines.push(`该风格要避免：${style.negative}`)
    } else {
      lines.push('没有选风格：可以在提示词里写一两句画面的视觉调性，但保持克制。')
    }
    if (previous) {
      lines.push(`\n当前提示词：${previous}`)
      lines.push(`用户希望这样修改：${String(feedback || '').trim() || '再优化一下'}`)
      lines.push('只按用户的修改意见调整，其余保持。')
    }
    const reply = await this.deps.callModel({
      system: SYSTEM,
      text: lines.join('\n'),
      purpose: 'image-prompt-writer',
      maxTokens: 2000,
      timeoutMs: 90_000,
      signal,
    })
    const { message, value } = lastJsonBlock(reply)
    let prompt = typeof value?.prompt === 'string' ? value.prompt.trim() : ''
    // A model that ignored the format still usually wrote the prompt as prose.
    if (!prompt && message && message.length > request.length) prompt = message.trim()
    if (!prompt) throw Object.assign(new Error('没能写出提示词，可以直接用原话生成。'), { code: 'writer-empty' })
    prompt = prompt.replace(/^(提示词|prompt)\s*[:：]\s*/iu, '').slice(0, MAX_PROMPT)
    return { prompt, note: value && message ? message.slice(0, 200) : '' }
  }
}
