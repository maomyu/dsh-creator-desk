/** Put a suggestion in the native, per-session draft. The composer owns submission. */
export function putInComposer(ctx, sessionId, text, { append = false, replaceExact, isCurrent } = {}) {
  if (!text || !isCurrent?.()) return 'skipped'
  const binding = ctx.get?.('sessions')?.binding?.(sessionId)
  const resolver = ctx.get?.('conversation')?.input
  if (!binding || !resolver) throw new Error('会话输入框还未就绪，请重试。')
  const input = resolver.for(binding.ctx)
  const existing = input.state.getSnapshot().draft
  const pristinePreset = typeof replaceExact === 'string' && replaceExact.length > 0 && existing === replaceExact
  const mode = pristinePreset ? 'replace' : append ? 'append' : 'keep'
  const result = existing === text || (mode === 'append' && existing?.includes(text)) ? 'preserved'
    : resolver.requestDraftInitialization(binding, { prompt: text, whenDraftExists: mode })
  if (result === 'blocked') input.notify('info', '上一条消息正在提交，请稍后再试。')
  else input.focus()
  return result
}
