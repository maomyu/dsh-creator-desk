/**
 * 随包技能交给宿主的唯一入口。
 *
 * 用插件根 ctx 注册，落在 skills 服务的全局层；注册进会话作用域会盖过用户
 * 自己装的同名技能。rank 600 让用户那份（500）优先。
 */
export function installSkillProviders(app, factories) {
  const install = scope => {
    const skills = scope?.skills
    const register = skills?.registerProvider
    if (typeof register !== 'function') return undefined
    const disposers = factories.map(factory => register.call(skills, factory))
    return () => { for (const dispose of disposers) if (typeof dispose === 'function') dispose() }
  }
  if (app?.skills) {
    const dispose = install(app)
    if (typeof dispose !== 'function') return false
    app.effect?.(() => dispose)
    return true
  }
  // 宿主还没挂上 skills 时先等它：插件静态 inject 里也有 'skills'，这里只是兜底。
  if (typeof app?.inject === 'function') {
    app.inject(['skills'], inner => inner.effect?.(() => install(inner)))
    return true
  }
  return false
}
