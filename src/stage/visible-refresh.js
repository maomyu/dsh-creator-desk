// Tool results can arrive in bursts. Keep one read in flight and replay a change
// received during it, so the last write still reaches the screen.
export function watchVisible(read, interval = 3000) {
  let stopped = false, pending = false, dirty = false, timer
  async function refresh() {
    if (stopped || document.visibilityState === 'hidden') return
    if (pending) { dirty = true; return }
    window.clearTimeout(timer)
    pending = true
    try {
      do {
        dirty = false
        await read()
      } while (!stopped && dirty && document.visibilityState !== 'hidden')
    } finally {
      pending = false
      if (!stopped && document.visibilityState !== 'hidden') timer = window.setTimeout(refresh, interval)
    }
  }
  const visibility = () => {
    window.clearTimeout(timer)
    if (document.visibilityState !== 'hidden') void refresh()
  }
  window.addEventListener('dsh:media-desk:changed', refresh)
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', visibility)
  void refresh()
  return () => {
    stopped = true
    window.clearTimeout(timer)
    window.removeEventListener('dsh:media-desk:changed', refresh)
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', visibility)
  }
}
