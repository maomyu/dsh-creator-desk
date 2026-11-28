/**
 * Playback rules shared by the 网感口播 monitor and the 成片 player. Plain
 * functions so the panel and the tests use the same code.
 */

/** How long a missing original counts as "still being prepared" before it is reported missing. */
export const SOURCE_WAIT_MS = 20_000

const two = value => String(value).padStart(2, '0')

export function clipTime(seconds, precise = false) {
  const value = Math.max(0, Number(seconds) || 0)
  if (!precise) {
    const whole = Math.floor(value)
    return `${two(Math.floor(whole / 60))}:${two(whole % 60)}`
  }
  const hundredths = Math.round(value * 100)
  const m = Math.floor(hundredths / 6000)
  const s = (hundredths - m * 6000) / 100
  return `${two(m)}:${s.toFixed(2).padStart(5, '0')}`
}

/** "position / total" in one precision; the position never reads past the end. */
export function clockText(position, duration) {
  const total = Math.max(0, Number(duration) || 0)
  const now = Math.min(Math.max(0, Number(position) || 0), total)
  return `${clipTime(now, true)} / ${clipTime(total, true)}`
}

/** The decoded media length once the player knows it, else the recorded one. */
export function mediaDuration(decoded, recorded) {
  if (Number.isFinite(decoded) && decoded > 0) return decoded
  return Number.isFinite(recorded) && recorded > 0 ? recorded : 0
}

/**
 * The version the monitor may load for this clip. A version id left over from
 * the previously shown clip (or one that was removed) falls back to the
 * original instead of asking the host for a version this clip does not have.
 */
export function monitorVersion(clip, version) {
  if (!clip || !version || version === 'source') return 'source'
  return (clip.versions ?? []).some(item => item.id === version) ? version : 'source'
}

/**
 * What the monitor shows when loading media failed.
 * kind: 'waiting' (original still being prepared, retrying), 'missing' (a file
 * or version is not there), 'error' (anything else; another format may help).
 */
export function mediaFailure(error, { version = 'source', waitedMs = 0 } = {}) {
  const code = error?.code
  const message = String(error?.message ?? '')
  if (code === 'source-missing' || (version === 'source' && message.startsWith('原片不存在'))) {
    if (waitedMs < SOURCE_WAIT_MS) return { kind: 'waiting', text: '原片准备中…', retryIn: 1000 }
    return { kind: 'missing', text: '原片不存在：工作台里没有找到这条口播的视频文件。文件回来后这里会自动恢复。', retryIn: 5000 }
  }
  if (code === 'version-missing' || message === '成片版本不存在') {
    return { kind: 'missing', text: '成片版本不存在，可能已被删除。', fallback: 'source' }
  }
  if (code === 'version-file-missing' || message.startsWith('成片文件不存在')) {
    return { kind: 'missing', text: message || '成片文件不存在。', fallback: 'source' }
  }
  return { kind: 'error', text: message || '视频没能载入。', retryFormat: true }
}
