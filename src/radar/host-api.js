/**
 * What other plugins in the host process can ask the radar for
 * (`globalThis.__dshViralRadarHost`, version HOST_API_VERSION — 3, set in host.js):
 *
 *   source({ url })                     the collected work behind a link: its text and picture addresses
 *   image({ url, signal })              the bytes of one of those pictures, in memory only
 *   sample({ evidenceId })              one sample in the shape the media desk keeps (插件规划/39c)
 *   refreshLink({ url, title, force })  a fresh 小红书 link (with xsec_token) for the same note
 *   resolve({ url })                    a pasted share link (short links followed) as { platform, itemId, url }
 *   transcribe({ evidenceId, signal })  the platform transcript of a video sample, charged to its study
 *   markBroken({ evidenceId, deskId })  the desk broke this work down: the board shows 「已拆」
 *   legacy()                            old breakdowns and topic cards, for the desk to move over once
 *
 * The radar only finds samples and accounts; breakdowns and topic cards are made in
 * the media desk. source/image/sample/legacy never write a file; image only requests
 * the two platforms' own picture hosts. transcribe makes one paid detail request at
 * most (counted against the sample's study) and writes the text back to the sample.
 */
import { imageURL, itemFromLink } from './adapters.js'
import { RadarError } from './errors.js'

export const IMAGE_MAX_BYTES = 8 * 1024 * 1024
export const IMAGE_TIMEOUT_MS = 15_000
/** Bumped when a method changes shape; the media desk reads it before using the interface. */
export const HOST_API_VERSION = 3
const MAX_REDIRECTS = 5
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'

const fail = (code, message) => new RadarError(code, message)
const refererFor = (url) => (imageURL(url, 'xiaohongshu') ? 'https://www.xiaohongshu.com/' : 'https://www.douyin.com/')

/** JPEG, PNG or WebP by the file's first bytes; '' for anything else. The address and headers are never trusted. */
export function imageMime(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return ''
}

/** Read a response body, stopping as soon as it passes the size cap. */
async function readCapped(response, limit) {
  const tooLarge = () => fail('IMAGE_TOO_LARGE', '这张图超过 8 MB，没有读取。')
  const reader = response.body?.getReader?.()
  if (!reader) {
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > limit) throw tooLarge()
    return bytes
  }
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      try { await reader.cancel() } catch {}
      throw tooLarge()
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
  }
  return Buffer.concat(chunks, size)
}

export function createHostApi({ store, fetcher = (...args) => fetch(...args), timeoutMs = IMAGE_TIMEOUT_MS, maxBytes = IMAGE_MAX_BYTES }) {
  /**
   * @param {{ url: string }} input - a work's link: equal to a sample's url, or the same work on the same platform
   * @returns {Promise<null | { platform: string, itemId: string, title: string, author: string, form: string, spoken: boolean, text: string, images: string[], cover: string }>}
   */
  async function source(input) {
    return store.sourceByUrl(input?.url)
  }

  /**
   * @param {{ url: string, signal?: AbortSignal }} input - an address from `source()`
   * @returns {Promise<{ buffer: Buffer, mime: 'image/jpeg' | 'image/png' | 'image/webp' }>}
   */
  async function image(input) {
    const first = imageURL(input?.url)
    if (!first) throw fail('IMAGE_URL_REFUSED', '只读取抖音、小红书图片域名上的 https 图片地址。')
    const outer = input?.signal
    if (outer?.aborted) throw Object.assign(new Error('已停止。'), { name: 'AbortError' })
    const control = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; control.abort() }, timeoutMs)
    const stop = () => control.abort()
    outer?.addEventListener?.('abort', stop, { once: true })
    // The deadline holds even if the transport ignores the signal.
    const aborted = new Promise((_, reject) => control.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true }))
    aborted.catch(() => {})
    const within = (work) => Promise.race([work, aborted])
    try {
      let url = first
      for (let hop = 0; ; hop++) {
        // Redirects are followed by hand so every hop is checked before it is requested.
        const response = await within(fetcher(url, {
          method: 'GET',
          redirect: 'manual',
          signal: control.signal,
          headers: { accept: 'image/webp,image/png,image/jpeg', 'user-agent': UA, referer: refererFor(url) },
        }))
        // A transport that followed a redirect by itself must still have ended on a picture host.
        if (response.url && !imageURL(response.url)) {
          try { await response.body?.cancel?.() } catch {}
          throw fail('IMAGE_URL_REFUSED', '图片地址跳到了平台图片域名之外，没有读取。')
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          try { await response.body?.cancel?.() } catch {}
          const to = response.headers?.get?.('location')
          let next = ''
          try { next = to ? imageURL(new URL(to, url).href) : '' } catch {}
          if (!next) throw fail('IMAGE_URL_REFUSED', '图片地址跳到了平台图片域名之外，没有读取。')
          if (hop >= MAX_REDIRECTS) throw fail('IMAGE_UNAVAILABLE', '图片地址跳转次数太多，没有读取。')
          url = next
          continue
        }
        if (response.status !== 200) {
          try { await response.body?.cancel?.() } catch {}
          throw fail('IMAGE_UNAVAILABLE', `图片没有取到（${response.status}）。地址有时效，重新采集这条作品后再试。`)
        }
        const declared = Number(response.headers?.get?.('content-length'))
        if (Number.isFinite(declared) && declared > maxBytes) {
          try { await response.body?.cancel?.() } catch {}
          throw fail('IMAGE_TOO_LARGE', '这张图超过 8 MB，没有读取。')
        }
        const buffer = await within(readCapped(response, maxBytes))
        const mime = imageMime(buffer)
        if (!mime) throw fail('IMAGE_TYPE', '取到的不是 JPEG、PNG 或 WebP 图片。')
        return { buffer, mime }
      }
    } catch (error) {
      if (error instanceof RadarError) throw error
      if (outer?.aborted) throw Object.assign(new Error('已停止。'), { name: 'AbortError' })
      if (timedOut) throw fail('IMAGE_TIMEOUT', '图片 15 秒内没有取完，已放弃。')
      throw fail('IMAGE_UNAVAILABLE', '图片没有取到（网络不通或地址已失效）。')
    } finally {
      clearTimeout(timer)
      outer?.removeEventListener?.('abort', stop)
      // Drop whatever is still in flight (an oversized or refused body is never read to the end).
      control.abort()
    }
  }

  /**
   * @param {{ evidenceId: string }} input
   * @returns {Promise<null | { evidenceId: string, platform: string, itemId: string, url: string, title: string, author: string,
   *   form: 'video' | 'image' | '', metrics: { likes: number|null, comments: number|null, collects: number|null, shares: number|null },
   *   tags: string[], text: string, spoken: boolean, sampledAt: string, research: null | { id: string, title: string } }>}
   */
  async function sample(input) {
    return store.sampleForDesk(input?.evidenceId)
  }

  /**
   * Charges the budget of the study the sample was collected in; a transcript already
   * made (or a 0.3.x upload with voice) is returned at no cost with `cached: true`.
   * @param {{ evidenceId: string, signal?: AbortSignal }} input
   * @returns {Promise<{ text: string, lines: number, cached: boolean }>}
   */
  async function transcribe(input) {
    const evidenceId = typeof input?.evidenceId === 'string' ? input.evidenceId.trim() : ''
    if (!evidenceId || evidenceId.length > 200) throw fail('INVALID_EVIDENCE', '需要样本的 evidenceId。')
    const studyId = await store.studyOfSample(evidenceId)
    const r = await store.transcribe({ evidenceId, ...(studyId ? { studyId } : {}) }, input?.signal)
    return { text: String(r.body || ''), lines: Number(r.lines) || 0, cached: Boolean(r.cached) }
  }

  /**
   * @param {{ evidenceId: string, deskId: string }} input - deskId: the breakdown's id in the desk
   * @returns {Promise<boolean>} false when the radar does not know this sample
   */
  async function markBroken(input) {
    return store.markBroken({ evidenceId: input?.evidenceId, deskId: input?.deskId })
  }

  /**
   * @returns {Promise<{ analyses: { id, title, body, breakdown, basis, createdAt, research, samples }[], topics: object[] }>}
   */
  async function legacy() {
    return store.legacy()
  }

  /**
   * A fresh 小红书 link with its xsec_token, for the same note only. Free when a copy already has
   * one; otherwise one search by title (charged). `force` skips the copies (their token went stale).
   * The result carries the note's workId; a `workId` from the caller must match the link, else the
   * ask is refused before any platform request (原帖身份 B).
   * @param {{ url: string, title?: string, force?: boolean, workId?: string, signal?: AbortSignal }} input
   */
  async function refreshLink(input) {
    return store.refreshLink({ url: input?.url, title: input?.title, force: input?.force === true, ...(input?.workId ? { workId: String(input.workId) } : {}) }, input?.signal)
  }

  /**
   * A pasted share link as the work it points at: short links (xhslink.com, v.douyin.com) are
   * followed one redirect, nothing else is fetched. A 小红书 link keeps its xsec_token.
   * @param {{ url: string, signal?: AbortSignal }} input
   * @returns {Promise<{ platform: string, itemId: string, url: string }>}
   */
  async function resolve(input) {
    return itemFromLink(String(input?.url || ''), { fetcher, signal: input?.signal })
  }

  return { version: HOST_API_VERSION, source, image, sample, transcribe, markBroken, legacy, refreshLink, resolve }
}

/** Publish the interface for other plugins in this process; it is removed when the radar is unloaded. */
export function installHostApi(ctx, options) {
  const api = createHostApi(options)
  globalThis.__dshViralRadarHost = api
  // Only remove our own: a reloaded radar may already have put a newer one there.
  ctx?.effect?.(() => () => { if (globalThis.__dshViralRadarHost === api) delete globalThis.__dshViralRadarHost })
  return api
}
