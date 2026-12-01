/**
 * 别的台（视频工作台、爆款雷达、生图工作台、声音工作台）通过 globalThis 上的宿主对象
 * 提供能力。取这四个全局一律走这里：对象不存在或 version 低于要求时，给一句用户能懂的话
 * （缺哪个插件、版本要多少、去 DSH Deck 安装/更新），不让 undefined.xxx 的 TypeError 漏给用户。
 */

export const DECK_ENTRY = '重新启用或更新「自媒体工作台」'

/** 契约里的接口名、最低版本、用户看得懂的插件名，以及缺失/过低时的错误码。 */
export const HOSTS = {
  video: { global: '__dshVideoWorkbenchHost', min: 5, name: '视频工作台', missingCode: 'NO_VIDEO_WORKBENCH', oldCode: 'VIDEO_WORKBENCH_OLD' },
  radar: { global: '__dshViralRadarHost', min: 3, name: '找样本（爆款雷达）', missingCode: 'NO_RADAR', oldCode: 'RADAR_OLD' },
  image: { global: '__dshImageWorkbenchHost', min: 2, name: '生图工作台', missingCode: 'NO_IMAGE_SERVICE', oldCode: 'IMAGE_WORKBENCH_OLD' },
  voice: { global: '__dshVoiceSeparationHost', min: 1, name: '声音工作台', missingCode: 'NO_VOICE_WORKBENCH', oldCode: 'VOICE_WORKBENCH_OLD' },
}

const specOf = (globalName) => Object.values(HOSTS).find((spec) => spec.global === globalName)

/** 工作台自己带的接口（雷达并进来以后就是本插件里的那一份）：全局上没有时用它。 */
const local = new Map()
export function setLocalHost(kind, api) {
  if (api) local.set(kind, api)
  else local.delete(kind)
}

/** 读一个台挂在 globalThis 上的接口，不检查版本；没挂时用工作台自己带的，再没有返回 undefined。 */
export function hostApi(kind) {
  const spec = HOSTS[kind]
  return spec ? globalThis[spec.global] ?? local.get(kind) : undefined
}

/**
 * 检查一个宿主对象：返回 {ok:true, host, version}，或 {ok:false, code, message}。
 * get 可以是对象本身，也可以是取对象的函数（延后到调用时再读 globalThis）。
 */
export function checkHost(get, globalName, minVersion, label, installHint = DECK_ENTRY) {
  const spec = specOf(globalName)
  const host = typeof get === 'function' ? get() : get
  if (!host) {
    return { ok: false, code: spec?.missingCode || 'HOST_MISSING', message: `还没有可用的${label}（最低 v${minVersion}）。请${installHint}后再试。` }
  }
  // 契约要求数字 version；拿字符串或没有版本号的旧接口一律按版本过低处理。
  if (!Number.isFinite(host.version) || host.version < minVersion) {
    const shown = Number.isFinite(host.version) ? `v${host.version}` : '没有版本号'
    return { ok: false, code: spec?.oldCode || 'HOST_OLD', message: `${label}版本过低（${shown}，最低 v${minVersion}）。请${installHint}后再试。` }
  }
  return { ok: true, host, version: host.version }
}

/** 要一个台的接口：不存在或版本不够就抛带 code 的可读错误（工具层会把它显示给用户）。 */
export function requireHost(get, globalName, minVersion, label, installHint) {
  const checked = checkHost(get, globalName, minVersion, label, installHint)
  if (checked.ok) return checked.host
  throw Object.assign(new Error(checked.message), { code: checked.code })
}

/** 可选依赖：返回 {host, problem}。不可用时 host 为 null、problem 是可读的一句话，不抛。 */
export function optionalHost(kind) {
  const spec = HOSTS[kind]
  if (!spec) return { host: null, problem: `不认识的依赖「${kind}」，请更新自媒体工作台。` }
  const checked = checkHost(hostApi(kind), spec.global, spec.min, spec.name)
  return checked.ok ? { host: checked.host, problem: '' } : { host: null, problem: checked.message }
}
