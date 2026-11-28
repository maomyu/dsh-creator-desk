export class RadarError extends Error {
  constructor(code, message, entry) {
    super(message)
    this.code = code
    if (entry) this.entry = entry
  }
}
export function need(value, code, message) {
  if (!value) throw new RadarError(code, message)
}
export function requestState(error) {
  if (['not_submitted', 'rejected', 'uncertain'].includes(error?.requestState)) return error.requestState
  if (['service-unconfigured', 'invalid-path', 'invalid-service', 'invalid-method', 'invalid-body'].includes(error?.code)) return 'not_submitted'
  return 'uncertain'
}
export function publicError(e) {
  if (e instanceof RadarError) return { code: e.code, message: e.message, ...(e.requestState ? { requestState: e.requestState } : {}), ...(e.entry ? { entry: e.entry } : {}) }
  const state = requestState(e)
  return {
    code: e?.name === 'AbortError' ? 'CANCELLED' : state === 'not_submitted' ? 'NOT_SUBMITTED' : state === 'rejected' ? 'REQUEST_REJECTED' : 'UNAVAILABLE',
    requestState: state,
    message: state === 'not_submitted'
      ? '这次请求尚未发送。请检查接口与密钥或取消状态，修正后可重新操作。'
      : state === 'rejected'
        ? '数据服务明确拒绝了这次请求。请检查密钥、余额或请求条件，修正后可重新操作。'
        : '这次请求的结果尚不确定，可能已经产生接口费用。请先核对服务商记录；不会自动再次请求。',
  }
}
export function text(value, max, field, optional = false) {
  if (optional && (value === undefined || value === '')) return ''
  need(
    typeof value === 'string' && value.trim() && value.length <= max,
    'INVALID_INPUT',
    `${field}需要提供文字，最长 ${max} 字符。`,
  )
  return value.trim()
}
