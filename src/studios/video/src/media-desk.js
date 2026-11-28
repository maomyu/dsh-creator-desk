/**
 * 视频工作台调用自媒体工作台的唯一入口：`globalThis.__dshMediaDeskHost`。
 * 最低版本 1。缺失或版本过低时返回能直接给用户看的话，不把 TypeError 抛给对话。
 */
export const MEDIA_DESK_MIN_VERSION = 1
export const MEDIA_DESK_ENTRY = '重新启用或更新「自媒体工作台」'
const MISSING = '稿件服务尚未就绪。请' + MEDIA_DESK_ENTRY + '后再试。'
const oldMessage = version => '稿件服务版本不兼容（' + (Number.isFinite(version) ? '当前 ' + version : '版本未知') + '，需要 ' + MEDIA_DESK_MIN_VERSION + ' 以上）。请' + MEDIA_DESK_ENTRY + '。'

/** 读宿主接口和版本：{ ok, desk, version } 或 { ok:false, code, message }。 */
export function mediaDeskStatus(target = globalThis) {
  const desk = target?.__dshMediaDeskHost
  if (!desk || (typeof desk !== 'object' && typeof desk !== 'function')) return { ok: false, code: 'NO_DESK', message: MISSING }
  const version = typeof desk.version === 'number' && Number.isFinite(desk.version) ? desk.version : NaN
  if (!Number.isFinite(version) || version < MEDIA_DESK_MIN_VERSION) return { ok: false, code: 'OLD_DESK', version: Number.isFinite(version) ? version : 0, message: oldMessage(version) }
  return { ok: true, desk, version }
}

/** 可以用就用，不能用返回 null；给「列对象、读封面」这类不允许打断的地方。 */
export function mediaDeskOrNull(target = globalThis) {
  const status = mediaDeskStatus(target)
  return status.ok ? status.desk : null
}

/** 必须用：缺失或版本过低时抛普通 Error（带 code/entry），由工具回执转成用户能看懂的话。 */
export function requireMediaDesk(target = globalThis) {
  const status = mediaDeskStatus(target)
  if (!status.ok) throw Object.assign(new Error(status.message), { code: status.code, entry: MEDIA_DESK_ENTRY })
  return status.desk
}
