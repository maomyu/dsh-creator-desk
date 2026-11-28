/**
 * 五台套件契约（插件规划/44）：别的台通过 globalThis 上的宿主接口提供能力。
 * 检查本身在 hosts.js；这里保留原有的 peerCheck / peerProblem / requirePeer 三个名字，
 * 调用方照旧用，取全局和版本判断只走一处。
 */
import { DECK_ENTRY, HOSTS, checkHost, hostApi, requireHost } from './hosts.js'

export { DECK_ENTRY }
export const PEERS = HOSTS

const UNKNOWN = (kind) => ({ ok: false, code: 'UNKNOWN_PEER', message: `不认识的依赖「${kind}」，请更新自媒体工作台。` })

/** @returns {{ok: true, host: object, version: number} | {ok: false, code: string, message: string}} */
export function peerCheck(kind, host = hostApi(kind)) {
  const spec = PEERS[kind]
  if (!spec) return UNKNOWN(kind)
  return checkHost(host, spec.global, spec.min, spec.name)
}

/** 缺失/过低时返回用户可读的一句话；可用时返回空串。 */
export function peerProblem(kind, host) {
  const checked = peerCheck(kind, host)
  return checked.ok ? '' : checked.message
}

/** 缺失/过低时抛带错误码的可读错误（工具层会把它显示给用户）；可用时返回宿主接口。 */
export function requirePeer(kind, host) {
  const spec = PEERS[kind]
  if (!spec) throw Object.assign(new Error(UNKNOWN(kind).message), { code: 'UNKNOWN_PEER' })
  return requireHost(host === undefined ? hostApi(kind) : host, spec.global, spec.min, spec.name)
}
