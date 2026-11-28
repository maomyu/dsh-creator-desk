/**
 * 打开自媒体工作台首页：找到首页助理的草稿（没有就建一份），打开它的对话，
 * 顺手在后台接回卡住的成片。
 *
 * 对话是空的就让它空着：用户还没说话时宿主不发任何话，agent 也就不该先想一轮。
 */
export async function openHome({ desk, dockSessions, openSession, recoverFilms }) {
  recoverFilms().catch(() => {})
  const existing = (await desk.load()).drafts.find((x) => x.kind === 'desk' && !x.batchRun)
  const home = existing || await desk.assistant()
  const opened = await openSession({ id: home.id })
  await dockSessions.settled(opened.sessionId)
  return opened
}

/**
 * 两个窗口可能同时点侧边栏：同一时间只开一次，后到的拿同一个结果，
 * 不会因为会话链接还没写进 store 就又建一段。做完（成功或失败）再放下一次。
 */
export function onceOpen(run) {
  let pending = null
  return () => (pending ||= Promise.resolve().then(run).finally(() => { pending = null }))
}
