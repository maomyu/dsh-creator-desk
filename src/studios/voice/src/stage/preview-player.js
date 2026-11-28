/**
 * 一条轨的试听。
 *
 * 有文件就放真的 audio，没有就只走进度；不管哪种，暂停、继续、换轨都由这里说了算。
 * 界面只管按 phase 画按钮，不再自己算时间，也就不会出现「停了进度、声音还在响」。
 */

const defaultNow = () =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()

const defaultCreateAudio = (src) =>
  typeof Audio === 'function' ? new Audio(src) : null

/**
 * @param {{
 *   createAudio?: (src: string) => any,
 *   now?: () => number,
 *   onChange?: (snapshot: {track: string|null, phase: 'idle'|'playing'|'paused', pos: number, src: string}) => void,
 * }} [options]
 */
export function createPreviewPlayer(options = {}) {
  const createAudio = options.createAudio ?? defaultCreateAudio
  const now = options.now ?? defaultNow
  const onChange = options.onChange ?? (() => {})

  let snap = { track: null, phase: 'idle', pos: 0, src: '' }
  let audio = null
  /** 没有音频（或音频还没报出时长）时，用来算进度的秒数。 */
  let spanMs = 5000
  /** 模拟进度：pos 归零那一刻的时间。 */
  let base = 0
  /** 暂停时停在的 pos。 */
  let held = 0

  const emit = () => onChange({ ...snap })

  const releaseAudio = () => {
    const el = audio
    audio = null
    if (!el) return
    try { el.onended = null } catch {}
    try { el.pause() } catch {}
  }

  /** 真的放出来了吗？拿不到时长、或者被浏览器挡住没开始，就当没有。 */
  const liveAudio = () => {
    if (!audio) return null
    const duration = Number(audio.duration)
    if (!isFinite(duration) || duration <= 0) return null
    if (audio.paused && !audio.ended) return null
    return audio
  }

  const measure = () => {
    const el = liveAudio()
    if (el) return Math.min(1, Math.max(0, (Number(el.currentTime) || 0) / Number(el.duration)))
    if (snap.phase === 'playing') return Math.min(1, Math.max(0, (now() - base) / spanMs))
    return held
  }

  const start = (track) => {
    releaseAudio()
    const src = String(track?.src || '')
    const seconds = Number(track?.seconds)
    spanMs = Math.max(1, (isFinite(seconds) && seconds > 0 ? seconds : 5) * 1000)

    let el = null
    if (src) {
      try { el = createAudio(src) } catch { el = null }
    }
    if (el) {
      try { el.currentTime = 0 } catch {}
      try { el.onended = () => { if (audio === el) finish(el) } } catch {}
      try { const p = el.play(); p?.catch?.(() => {}) } catch {}
      audio = el
    }

    base = now()
    held = 0
    snap = { track: String(track?.id ?? ''), phase: 'playing', pos: 0, src }
    emit()
  }

  function finish(el) {
    if (el) { try { el.pause() } catch {} }
    if (audio === el) audio = null
    held = 0
    snap = { ...snap, phase: 'idle', pos: 0 }
    emit()
  }

  const pause = () => {
    if (snap.phase !== 'playing') return snap
    held = measure()
    if (audio) { try { audio.pause() } catch {} }
    snap = { ...snap, phase: 'paused', pos: held }
    emit()
    return snap
  }

  const resume = () => {
    if (snap.phase !== 'paused') return snap
    base = now() - held * spanMs
    if (audio) {
      try { const p = audio.play(); p?.catch?.(() => {}) } catch {}
    }
    snap = { ...snap, phase: 'playing' }
    emit()
    return snap
  }

  const stop = () => {
    if (snap.phase === 'idle' && !audio) return snap
    releaseAudio()
    held = 0
    snap = { track: null, phase: 'idle', pos: 0, src: '' }
    emit()
    return snap
  }

  return {
    /** 点同一条：放 → 暂停 → 接着放；点另一条：前一条停，新的从开头放。 */
    toggle(track) {
      const id = String(track?.id ?? '')
      if (!id) return snap
      if (snap.track === id && snap.phase === 'playing') return pause()
      if (snap.track === id && snap.phase === 'paused') return resume()
      start(track)
      return snap
    },
    pause,
    resume,
    stop,
    /** 播放中每一帧推一次，把播放头和进度对上真的声音。 */
    tick() {
      if (snap.phase !== 'playing') return snap
      if (audio?.ended) {
        finish(audio)
        return snap
      }
      const pos = measure()
      if (pos >= 0.999) {
        finish(audio)
        return snap
      }
      if (Math.abs(pos - snap.pos) > 0.0005) {
        snap = { ...snap, pos }
        emit()
      }
      return snap
    },
    snapshot: () => ({ ...snap }),
    destroy() { stop() },
  }
}
