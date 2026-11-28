/**
 * Put a suggestion in the native, per-session draft. The composer owns submission.
 *
 * 所有「往输入框写一句」的入口（开场提示、选题卡、回执动作、画风、排期、复盘）
 * 都走这里：
 * - isCurrent 不成立时不写（切换会话后旧写入不会落到新会话）；
 * - 写入前等会话绑定和原生输入框就绪，不在切换瞬间静默丢掉；
 * - 写完输入框聚焦，光标停在末尾（宿主的 setDraft / appendDraft 都以 selectEnd 收尾）；
 * - 连点两次同一句按「整行/整段」判断，不写重也不清空；
 * - replace 可以整段替换；replace + 空字符串就是清空（`/` 命令发出去以后用）。
 */

function composerOf(ctx, sessionId) {
  try {
    const binding = ctx.get?.('sessions')?.binding?.(sessionId)
    const resolver = ctx.get?.('conversation')?.input
    const input = binding && resolver?.for(binding.ctx)
    return input ? { binding, resolver, input } : null
  } catch {
    return null
  }
}

function draftOf(input) {
  try {
    const snapshot = input.state?.getSnapshot?.()
    return typeof snapshot?.draft === 'string' ? snapshot.draft : ''
  } catch {
    return ''
  }
}

function focusInput(input) {
  try { input.focus?.() } catch {}
}

function notifyInput(input, level, text) {
  try { input.notify?.(level, text) } catch {}
}

/** 已经是输入框里独立的一行/一段：重复点同一个按钮时不再追加。 */
function hasSuggestion(existing, text) {
  const wanted = text.trim()
  if (!wanted) return false
  const lines = existing.split(/\r?\n/).map((line) => line.trim())
  if (lines.includes(wanted)) return true
  return existing.split(/\n{2,}/).some((block) => block.trim() === wanted)
}

function setDraft(input, text) {
  try {
    if (typeof input?.setDraft !== 'function') return false
    input.setDraft(text)
    return true
  } catch {
    return false
  }
}

/**
 * 等这个会话的原生输入框出现。会话刚切过来、输入壳还没挂上时，
 * 回填不该直接报错或悄悄丢掉；超时就返回 null，由调用方决定怎么提示。
 */
export async function waitForComposer(ctx, sessionId, { isCurrent, timeout = 1500, interval = 40 } = {}) {
  const duration = Math.max(0, Number(timeout) || 0)
  const deadline = Date.now() + duration
  let expired = !duration
  const timer = duration <= 2147483647 && setTimeout(() => { expired = true }, duration)
  try {
    while (typeof isCurrent !== 'function' || isCurrent()) {
      const composer = composerOf(ctx, sessionId)
      if (composer || expired || (!timer && Date.now() >= deadline)) return composer
      await new Promise(resolve => setTimeout(resolve, interval))
    }
    return null
  } finally { clearTimeout(timer) }
}

export function putInComposer(ctx, sessionId, text, { append = false, replaceExact, replace = false, isCurrent } = {}) {
  if (typeof isCurrent !== 'function' || !isCurrent()) return 'skipped'
  const value = String(text ?? '')
  if (!value && !replace) return 'skipped'
  const composer = composerOf(ctx, sessionId)
  if (!composer) throw new Error('会话输入框还未就绪，请重试。')
  const { binding, resolver, input } = composer
  const existing = draftOf(input)

  const mode = replace ? 'replace'
    : typeof replaceExact === 'string' && replaceExact.length > 0 && existing === replaceExact ? 'replace'
      : append ? 'append' : 'keep'

  if ((mode !== 'replace' && existing === value) || (mode === 'append' && hasSuggestion(existing, value))) {
    focusInput(input)
    return 'preserved'
  }

  let result
  if (mode === 'replace' && setDraft(input, value)) {
    result = 'applied'
  } else if (mode === 'append' && typeof resolver.requestDraftInitialization !== 'function' && setDraft(input, existing.trim() ? `${existing}\n\n${value}` : value)) {
    result = 'applied'
  } else {
    result = resolver.requestDraftInitialization(binding, { prompt: value, whenDraftExists: mode })
  }

  if (result === 'blocked') notifyInput(input, 'info', '上一条消息正在提交，请稍后再试。')
  else focusInput(input)
  return mode === 'replace' && value === '' ? 'cleared' : result
}
