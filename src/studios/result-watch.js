// A completed result may still change in another desk. Native events wake the pane
// immediately, while a slower idle read also picks up external file changes.
export function watchStudioResult({ sessions, sessionId, read, isBusy, visibility = document }) {
  let timer, due = Infinity, source, off, revision, stopped = false, reading = false, dirty = false, initialized = false
  function schedule(delay) {
    if (stopped || visibility.hidden || due <= Date.now() + delay) return
    clearTimeout(timer)
    due = Date.now() + delay
    timer = setTimeout(tick, delay)
  }
  function wake() {
    if (reading) dirty = true
    else schedule(100)
  }
  async function tick() {
    due = Infinity
    if (stopped || visibility.hidden || reading) return
    reading = true
    let delay = 2000
    try {
      await read()
      if (!isBusy()) delay = 15000
    } catch { /* The pane shows the error. Retry at the active cadence. */ }
    finally {
      reading = false
      schedule(dirty ? 100 : delay)
      dirty = false
    }
  }
  function bind() {
    const next = sessions.binding(sessionId)?.eventSource
    if (next === source) return
    off?.()
    off = undefined
    source = next
    if (!source) return
    if (initialized) wake()
    revision = source.getSnapshot().revision
    off = source.subscribe(() => {
      const snapshot = source.getSnapshot()
      if (revision === snapshot.revision) return
      const changed = snapshot.revision === revision + 1 ? snapshot.change?.entries : undefined
      revision = snapshot.revision
      if (!changed || changed.some(({event}) => /^(?:tool\/(?:result|call|ptc-dispatch)|job\/|turn\/end|user\/message)/u.test(event.type))) wake()
    })
  }
  const visible = () => {
    clearTimeout(timer)
    due = Infinity
    if (!visibility.hidden) wake()
  }
  bind()
  initialized = true
  const offList = sessions.list?.subscribe?.(bind)
  visibility.addEventListener('visibilitychange', visible)
  tick()
  return () => {
    stopped = true
    clearTimeout(timer)
    off?.()
    offList?.()
    visibility.removeEventListener('visibilitychange', visible)
  }
}

// The session id lives on the native content wrapper. Observing the whole document
// would wake both inactive workbenches on every text chunk and every media update.
export function observeFrameSession(frame, changed) {
  const owner = frame?.closest('[data-conversation-content]')
  const sync = () => changed(owner?.dataset.conversationSession || '')
  sync()
  if (!owner) return
  const observer = new MutationObserver(sync)
  observer.observe(owner, { attributes: true, attributeFilter: ['data-conversation-session'] })
  return () => observer.disconnect()
}
