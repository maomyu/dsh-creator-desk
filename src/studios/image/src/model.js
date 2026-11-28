/**
 * One-shot calls to DSH's current default chat model. No DSH session is
 * created; the request is tagged with `purpose` so it is identifiable in
 * logs. Used by the style studio and the prompt writer.
 */
const DEFAULT_TIMEOUT_MS = 120_000

/**
 * @param {object} deps
 * @param {() => object|undefined} deps.llm - DSH llm service
 * @param {() => object|undefined} deps.defaultModel - agentDefaultModel service
 * @param {() => object|undefined} deps.attachments - attachment store
 */
export function createModelCaller(deps) {
  /**
   * @param {object} request
   * @param {string} request.system
   * @param {string} request.text
   * @param {string[]} [request.images] - data URLs
   * @param {string} request.purpose
   * @param {number} [request.maxTokens]
   * @param {AbortSignal} [request.signal]
   * @returns {Promise<string>} the assistant's text
   */
  return async function callModel({ system, text, images = [], purpose, maxTokens = 4000, timeoutMs = DEFAULT_TIMEOUT_MS, signal }) {
    const llm = deps.llm()
    if (!llm?.prepareCall) throw new Error('DSH 的模型服务不可用。')
    const selection = deps.defaultModel()?.currentSelection?.()
    if (!selection?.provider || !selection?.model) throw new Error('DSH 还没有设置默认对话模型。')

    const content = [{ type: 'text', text }]
    if (images.length) {
      const store = deps.attachments()
      if (!store?.saveImage) throw new Error('当前环境不能把图片发给模型。')
      for (const dataUrl of images) {
        const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/u.exec(dataUrl)
        if (!match) continue
        const ref = await store.saveImage({ data: new Uint8Array(Buffer.from(match[2], 'base64')), mediaType: match[1], name: 'reference' })
        content.push({ type: 'image', attachment: ref })
      }
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('模型响应超时')), timeoutMs)
    const onAbort = () => controller.abort(signal.reason)
    signal?.addEventListener?.('abort', onAbort, { once: true })
    try {
      const { createUserMessage, BlockAssembler } = await import('@deepseek-ai/dsh-llm')
      const call = await llm.prepareCall({ provider: selection.provider, model: selection.model, maxTokens }, controller.signal)
      if (images.length && !call.inputModalities?.includes('image')) {
        throw Object.assign(new Error(`当前默认模型 ${selection.model} 不能看图；在 DSH 设置里换成支持图片的模型。`), { code: 'no-vision' })
      }
      const options = {
        ...call.config,
        system,
        messages: [createUserMessage({ content, source: { kind: `image-workbench-${purpose}` } })],
        purpose,
        signal: controller.signal,
      }
      const assembler = new BlockAssembler()
      for await (const chunk of call.stream(options)) assembler.push(chunk)
      const finish = assembler.finish
      if (finish?.kind === 'error' || finish?.kind === 'aborted') {
        throw new Error(finish.failure?.message || '模型调用失败')
      }
      return assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('\n')
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
    }
  }
}

/** Pull the last valid fenced JSON block out of a reply. */
export function lastJsonBlock(raw) {
  const source = String(raw || '')
  const fences = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)```/giu)]
  for (let index = fences.length - 1; index >= 0; index -= 1) {
    try {
      const value = JSON.parse(fences[index][1])
      const message = (source.slice(0, fences[index].index) + source.slice(fences[index].index + fences[index][0].length)).trim()
      return { message, value }
    } catch {
      // keep looking at earlier fences
    }
  }
  const brace = source.lastIndexOf('{"')
  if (brace >= 0) {
    try {
      return { message: source.slice(0, brace).trim(), value: JSON.parse(source.slice(brace)) }
    } catch {}
  }
  return { message: source.trim(), value: null }
}
