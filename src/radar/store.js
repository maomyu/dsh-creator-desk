import {
  mkdir,
  readFile,
  writeFile,
  rename,
  lstat,
  readdir,
  unlink,
  realpath,
} from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { buildRequest, normalize, xhsMediaFrom, imageURL, workFromURL, workIdOf } from './adapters.js'
import { need, text, publicError, requestState } from './errors.js'
import { withWriteLock } from './write-lock.js'
import { heat } from './heat.js'
import { exportTopic } from './topic.js'
import { playUrlFrom, transcribeUrl, transcribeReady, transcriptBody } from './transcribe/index.js'
const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
const now = () => new Date().toISOString()
const empty = () => ({ version: 1, studies: [], batches: [], documents: [], accounts: [] })
export const DEFAULT_BUDGET = 20
export const MAX_BUDGET = 200
// Studies were added in 0.2.0; older libraries simply have none.
const withStudies = (s) => (Array.isArray(s.studies) ? s : { ...s, studies: [] })
export function escapeHTML(s) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
}
const cell = (s) => String(s ?? '未知').replace(/[\r\n|]/g, ' ')
const plain = (s) =>
  String(s ?? '')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\\[\]()`!]/g, (c) => '\\' + c)
// Preserve an HTTPS source as one autolink. Delimiters inside a platform URL
// must not become Markdown links or split a table into additional columns.
const markdownURL = (value) =>
  `<${String(value).replace(/[\\[\]()`<>|]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}>`
/** Attach heat tags to a page of rows. Kept on the row so the board and exports agree. */
function tagged(items) {
  const signals = heat(items).rows
  return items.map((x, i) => ({ ...x, heat: signals[i] }))
}
const studyTitle = (value) => {
  const title = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
  need(title, 'INVALID_INPUT', '研究需要一个名字，例如赛道、产品或账号。')
  return title
}
/** Record that a study now contains something, and mark it fresh. */
function touch(s, studyId, id, field) {
  const study = s.studies.find((x) => x.id === studyId)
  need(study, 'NOT_FOUND', '没有这个研究。')
  if (!study[field].includes(id)) study[field].push(id)
  study.updatedAt = now()
}
const tagLabels = (h) => (h ? [...(h.multiple >= 3 ? [`超常 ${h.multiple}×`] : []), ...h.tags.filter((t) => t !== '超常')] : [])
/** A request whose outcome is still unknown. An unreadable answer that did arrive is not one. */
const blocking = (b) => ['requesting', 'uncertain'].includes(b.status) && b.error?.code !== 'UNRECOGNIZED_SCHEMA'
/** Whether what was said in this work has been read: a transcript, or a video the user uploaded with voice in it. */
export const spokenRead = (r) => r?.availableContent === 'transcript' || (r?.availableContent === 'uploaded' && r.uploadKind === 'video' && r.uploadLines > 0)
/**
 * One sample as the media desk keeps it (插件规划/39c). The text is the richest copy of the
 * work (a later detail or transcript); heat, metrics and the collection time are the cited
 * copy's own. The study is the first one holding that copy's batch. null when unknown.
 */
function deskSample(s, evidenceId) {
  const id = typeof evidenceId === 'string' ? evidenceId.trim() : ''
  if (!id || id.length > 200) return null
  const rows = []
  let hit = null
  for (const b of s.batches) for (const r of b.items || []) { rows.push({ r, b }); if (r.evidenceId === id) hit = { r, b } }
  if (!hit) return null
  const same = rows.filter((x) => x.r.platform === hit.r.platform && String(x.r.itemId) === String(hit.r.itemId))
  let best = hit.r
  for (const { r } of same) if ((r.body?.length || 0) > (best.body?.length || 0)) best = r
  const form = hit.r.platform === 'douyin' ? 'video' : hit.r.platform === 'xiaohongshu' ? hit.r.form || same.find((x) => x.r.form)?.r.form || '' : ''
  const study = studyOf(s, hit.b.id) || s.studies.find((x) => same.some(({ b }) => x.batches.includes(b.id)))
  const m = hit.r.metrics || {}
  const n = (v) => (Number.isFinite(v) ? v : null)
  return {
    evidenceId: hit.r.evidenceId,
    platform: hit.r.platform,
    itemId: String(hit.r.itemId ?? ''),
    url: hit.r.url || '',
    title: String(hit.r.title || same.find((x) => x.r.title)?.r.title || '').slice(0, 300),
    author: String(hit.r.author?.name || same.find((x) => x.r.author?.name)?.r.author.name || ''),
    form,
    metrics: { likes: n(m.likes), comments: n(m.comments), collects: n(m.collects), shares: n(m.shares) },
    tags: tagLabels(hit.r.heat),
    text: typeof best.body === 'string' ? best.body.slice(0, 12000) : '',
    spoken: same.some((x) => spokenRead(x.r)),
    sampledAt: hit.b.sampledAt || '',
    research: study ? { id: study.id, title: study.title } : null,
  }
}
/** A study's benchmark accounts: linked as accounts, or (radar 0.3.x and earlier) under its documents. */
const studyAccounts = (s, study) => s.accounts.filter((a) => study.accounts.includes(a.id) || study.documents.includes(a.id))
/** The study a batch belongs to: the first one that holds it (a reused snapshot can sit in several). */
const studyOf = (s, batchId) => s.studies.find((x) => x.batches.includes(batchId)) || null
/** What an old radar breakdown was based on, in the desk's words: frames, transcript, text or title. */
function basisOf(s, doc) {
  if (!doc.breakdown) return 'title'
  const cited = doc.evidence?.[0]?.evidenceId
  const rows = s.batches.flatMap((b) => b.items || [])
  const row = rows.find((r) => r.evidenceId === cited)
  const copies = row ? rows.filter((r) => r.platform === row.platform && String(r.itemId) === String(row.itemId)) : []
  if (copies.some((r) => r.availableContent === 'uploaded')) return 'frames'
  if (copies.some((r) => r.availableContent === 'transcript')) return 'transcript'
  return copies.some((r) => r.body) ? 'text' : 'title'
}
export class RadarStore {
  constructor(directory, { hub = () => undefined, lockWaitMs = 10000 } = {}) {
    need(
      isAbsolute(directory || ''),
      'INVALID_DIRECTORY',
      '爆款雷达需要独立的绝对存储目录。',
    )
    this.directory = directory
    this.hub = hub
    this.pending = new Map()
    this.playUrls = new Map()
    this.transcribing = new Map()
    this.transcriber = { ready: transcribeReady, run: transcribeUrl }
    this.retryDelays = [1500, 4000]
    this.lockWaitMs = lockWaitMs
  }
  async init() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    need(
      !(await lstat(this.directory)).isSymbolicLink(),
      'UNSAFE_PATH',
      '存储目录不能是符号链接。',
    )
    this.directory = await realpath(this.directory)
  }
  async loadState() {
    await this.init()
    try {
      const p = join(this.directory, 'library.json')
      need(
        !(await lstat(p)).isSymbolicLink(),
        'UNSAFE_PATH',
        '资料库文件不能是符号链接。',
      )
      const s = JSON.parse(await readFile(p, 'utf8'))
      need(
        s.version === 1 &&
          Array.isArray(s.batches) &&
          Array.isArray(s.documents) &&
          Array.isArray(s.accounts),
        'INVALID_STATE',
        '资料库无法识别，请保留原文件后恢复备份。',
      )
      return withStudies(s)
    } catch (e) {
      if (e.code === 'ENOENT') return empty()
      throw e
    }
  }
  async state() {
    await this.init()
    // A receipt is written before merging an already received paid result. Reading
    // after a crash or a bounded lock timeout completes that merge without a retry.
    if ((await readdir(this.directory)).some((x) => /^receipt-[a-f0-9-]+\.json$/.test(x)))
      return this.update((s) => structuredClone(s))
    return this.loadState()
  }
  async receipt(id, patch) {
    const filename = `receipt-${id.slice(6)}.json`
    const target = join(this.directory, filename)
    const temporary = target + '.' + randomUUID() + '.tmp'
    await writeFile(temporary, JSON.stringify({ version: 1, id, patch }) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temporary, target)
  }
  async update(fn) {
    await this.init()
    return withWriteLock(this.directory, async () => {
      const s = await this.loadState()
      const receipts = (await readdir(this.directory)).filter((x) => /^receipt-[a-f0-9-]+\.json$/.test(x))
      for (const file of receipts) {
        const path = join(this.directory, file)
        const stat = await lstat(path)
        need(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 3000000, 'INVALID_RECEIPT', '采集恢复文件无法识别，请保留原文件。')
        const receipt = JSON.parse(await readFile(path, 'utf8'))
        need(receipt.version === 1 && receipt.id === `batch-${file.slice(8, -5)}` && receipt.patch && typeof receipt.patch === 'object', 'INVALID_RECEIPT', '采集恢复文件无法识别，请保留原文件。')
        const batch = s.batches.find((x) => x.id === receipt.id)
        need(batch, 'INVALID_RECEIPT', '采集恢复文件缺少对应记录，请保留原文件。')
        Object.assign(batch, receipt.patch)
      }
      const result = await fn(s)
      const p = join(this.directory, `.state-${randomUUID()}.tmp`)
      try {
        await writeFile(p, JSON.stringify(s, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
        await rename(p, join(this.directory, 'library.json'))
      } finally {
        await unlink(p).catch((e) => { if (e.code !== 'ENOENT') throw e })
      }
      // Removing a receipt is safe only after the atomic library replacement.
      for (const file of receipts) await unlink(join(this.directory, file))
      return result
    }, { timeoutMs: this.lockWaitMs })
  }
  async settle(id, patch) {
    await this.receipt(id, patch)
    await this.update((s) => {
      // The quota counts platform requests, not attempts: a request that was never sent, or
      // one the service rejected before billing, gives its slot back (once).
      if (patch.status !== 'failed' || !['not_submitted', 'rejected'].includes(patch.requestState)) return
      const batch = s.batches.find((x) => x.id === id)
      if (!batch?.studyId || batch.slotRefunded) return
      const study = s.studies.find((x) => x.id === batch.studyId)
      if (!study) return
      study.used = Math.max(0, study.used - 1)
      batch.slotRefunded = true
    })
    return this.read(id)
  }
  async status() {
    const h = this.hub()
    let configured = false
    if (h?.dataRequest)
      try {
        configured = Boolean((await h.status())?.services?.tikhub)
      } catch {}
    const s = await this.state()
    return {
      available: Boolean(h?.dataRequest),
      configured,
      counts: {
        batches: s.batches.length,
        reports: s.documents.filter((x) => x.kind === 'report').length,
        accounts: s.accounts.length,
      },
      batches: s.batches
        .map(({ items, ...b }) => ({ ...b, count: items.length }))
        .reverse(),
      // Breakdowns and topic cards saved by 0.3.x moved to the media desk; they stay readable by id.
      documents: s.documents.filter((x) => x.kind === 'report').map(({ body, ...d }) => d).reverse(),
      accounts: s.accounts.map(({ body, ...d }) => d),
      directory: this.directory,
      limitations: [
        '每次采集只请求一页或一条详情，最多保存 50 条；不自动翻页或重试。',
        '公众号只支持文章链接详情；互动指标和关键词搜索未接入。',
        '对标账号为手动维护的观察清单；不会后台定时取数。',
      ],
    }
  }
  async collect(input, signal) {
    // 小红书的图文和视频是两个详情接口；搜索时已经记下这条是哪一种。
    if (input.platform === 'xiaohongshu' && input.kind === 'detail' && !input.noteType) {
      const known = (await this.state()).batches.flatMap((b) => b.items || []).find((r) => r.platform === 'xiaohongshu' && r.itemId === input.itemId && r.form)
      if (known?.form === 'video') input = { ...input, noteType: 'video' }
    }
    const request = buildRequest(input),
      fingerprint = hash(request),
      fresh = await this.state()
    const studyId = typeof input.studyId === 'string' ? input.studyId : ''
    if (studyId) need(fresh.studies.some((x) => x.id === studyId), 'NOT_FOUND', '没有这个研究。')
    if (signal?.aborted) {
      const e = new Error('Operation cancelled before submission')
      e.name = 'AbortError'
      e.requestState = 'not_submitted'
      throw e
    }
    // Existing snapshot returned unless refresh explicitly asks for another paid request.
    const previous = [...fresh.batches]
      .reverse()
      .find((x) => x.fingerprint === fingerprint && x.status === 'ready')
    if (previous && input.refresh !== true) {
      if (studyId) await this.attach(studyId, previous.id)
      return { ...previous, cached: true }
    }
    need(
      !this.pending.has(fingerprint),
      'IN_PROGRESS',
      '相同采集正在进行；不会重复请求。',
    )
    const h = this.hub()
    need(
      h?.dataRequest,
      'PROVIDER_MISSING',
      '请安装支持数据请求的「接口与密钥」版本（0.5.0 或更新版本）。',
    )
    const token = randomUUID()
    this.pending.set(fingerprint, token)
    let id
    try {
      id = 'batch-' + randomUUID()
      const startedAt = now()
      // Durable pending record is saved before external chargeable IO. A prior uncertain
      // operation blocks automatic replay, including after a restart.
      const admission = await this.update((s) => {
        // Another process may have finished after the optimistic read above.
        // Recheck while holding the same lock that admits a chargeable request.
        const ready = [...s.batches].reverse().find(
          (b) => b.fingerprint === fingerprint && b.status === 'ready',
        )
        if (ready && input.refresh !== true) return { cached: ready }
        if (studyId) {
          const study = s.studies.find((x) => x.id === studyId)
          need(study, 'NOT_FOUND', '没有这个研究。')
          // The budget is the user's spending cap for this study. Reaching it stops
          // collection here; raising it is the user's call (setBudget), not the assistant's.
          need(
            study.used < study.budget,
            'BUDGET_REACHED',
            `这个研究的数据请求额度已用完（${study.used} / ${study.budget} 次）。请让用户决定是否提高额度。`,
          )
          study.used += 1
          study.updatedAt = now()
          if (!study.batches.includes(id)) study.batches.push(id)
        }
        need(
          !s.batches.some(
            (b) =>
              b.fingerprint === fingerprint && blocking(b),
          ),
          'UNCERTAIN',
          '相同请求的上次结果尚不确定。请核对服务商记录，不会自动重发。',
        )
        need(
          s.batches.length < 500,
          'LIBRARY_FULL',
          '采集记录已达 500 条，请导出需要保留的内容，再删除未被引用的旧记录。',
        )
        s.batches.push({
          id,
          fingerprint,
          status: 'requesting',
          startedAt,
          requester: { pid: process.pid, token },
          ...(studyId ? { studyId } : {}),
          platform: input.platform,
          kind: input.kind || 'search',
          keyword: request.body?.keyword || request.query?.keyword || '',
          collection: { platform: input.platform, kind: input.kind || 'search', ...((input.kind || 'search') === 'search' ? { keyword: request.body?.keyword || request.query.keyword, sort: input.sort || 'popular', period: input.period || 'all' } : input.platform === 'wechat' ? { url: request.body.url } : { itemId: input.itemId }) },
          request: {
            path: request.path,
            method: request.method,
            docs: request.docs,
          },
          items: [],
        })
        return { accepted: true }
      })
      if (admission.cached) {
        if (studyId) await this.attach(studyId, admission.cached.id)
        return { ...admission.cached, cached: true }
      }
      let response
      try {
        if (signal?.aborted) {
          const error = new Error('Operation cancelled before submission')
          error.name = 'AbortError'
          error.requestState = 'not_submitted'
          throw error
        }
        const { docs, ...wire } = request
        // TikHub 只对成功（200）的请求计费。接口抖动（400/408/429/5xx、超时、断线）自动再试两次。
        const shaky = (e) => !signal?.aborted && e?.name !== 'AbortError' && ([400, 408, 429].includes(e?.status) || e?.status >= 500 || ['timeout', 'network'].includes(e?.code))
        for (let attempt = 0; ; attempt++) {
          try {
            response = await h.dataRequest({ ...wire, caller: '爆款雷达', signal, timeout: 60000 })
            break
          } catch (e) {
            if (attempt >= this.retryDelays.length || !shaky(e)) throw Object.assign(e, { attempts: attempt + 1 })
            await new Promise((r) => setTimeout(r, this.retryDelays[attempt]))
          }
        }
      } catch (e) {
        const state = requestState(e)
        await this.settle(id, {
          status: state === 'uncertain' ? 'uncertain' : 'failed',
          requestState: state,
          completedAt: now(),
          error: publicError(e),
        })
        throw e
      }
      const sampledAt = now()
      // Video addresses expire in about a day: keep them in memory only, for a transcript right after.
      if (input.platform === 'douyin' && input.kind === 'detail') {
        const play = playUrlFrom(response.payload)
        if (play) this.playUrls.set(String(input.itemId), { url: play, at: Date.now() })
      }
      if (input.platform === 'xiaohongshu' && input.kind === 'detail') {
        const media = xhsMediaFrom(response.payload, input.itemId)
        if (media.video) this.playUrls.set(String(input.itemId), { url: media.video, at: Date.now() })
      }
      let data
      try {
        data = normalize(response.payload, { ...input, ...(input.platform === 'wechat' ? { url: request.body.url } : {}) })
      } catch (e) {
        // The answer arrived and was read: an unknown shape is a known outcome, not a pending one.
        if (e.code === 'UNRECOGNIZED_SCHEMA') e.requestState = 'received'
        e.requestState ||= 'uncertain'
        await this.settle(id, {
          status: ['rejected', 'received'].includes(e.requestState) ? 'failed' : 'uncertain',
          requestState: e.requestState,
          responseHash: hash(response.payload),
          completedAt: sampledAt,
          requestId: String(response.requestId || '').slice(0, 200),
          error: publicError(e),
        })
        throw e
      }
      return await this.settle(id, {
        ...data,
        title: input.kind === 'detail' ? data.items[0]?.title || '' : '',
        status: 'ready',
        sampledAt,
        requestId: String(response.requestId || '').slice(0, 200),
        responseHash: hash(response.payload),
        scope: 'one-page',
        filters: { sort: input.sort || 'popular', period: input.period || 'all' },
        warnings: [
          '接口快照不等于平台全量榜单；指标只是上游返回值，不能证明传播原因。',
          ...(input.platform === 'douyin' ? ['只取得标题/描述与互动计数，未观看视频、转写音频或读取评论。'] : []),
        ],
        items: tagged(data.items).map((x) => ({ ...x, evidenceId: `${id}:${x.itemId}` })),
        median: heat(data.items).median,
      })
    } finally {
      this.pending.delete(fingerprint)
    }
  }

  /* ───────────── studies ───────────── */

  /** A study is one subject: its samples, reports and accounts stay together. */
  async createStudy(input = {}) {
    const title = studyTitle(input.title)
    const budget = input.budget === undefined ? DEFAULT_BUDGET : Number(input.budget)
    need(Number.isInteger(budget) && budget >= 1 && budget <= MAX_BUDGET, 'INVALID_BUDGET', `额度需要 1–${MAX_BUDGET} 次。`)
    return this.update((s) => {
      need(s.studies.length < 200, 'LIBRARY_FULL', '研究已达 200 个，请先删除不再需要的研究。')
      const study = {
        id: 'study-' + randomUUID(),
        title,
        budget,
        used: 0,
        batches: [],
        documents: [],
        accounts: [],
        chats: [],
        origin: input.origin === 'chat' ? 'chat' : 'panel',
        // A study opened by typing a sentence is named by the assistant later.
        named: input.named !== false,
        createdAt: now(),
        updatedAt: now(),
      }
      s.studies.push(study)
      return study
    })
  }

  async renameStudy(input) {
    const title = studyTitle(input.title)
    return this.update((s) => {
      const study = s.studies.find((x) => x.id === input.id)
      need(study, 'NOT_FOUND', '没有这个研究。')
      study.title = title
      study.named = true
      study.updatedAt = now()
      return study
    })
  }

  /** Only the user changes the spending cap; the tools never call this. */
  async setBudget(input) {
    const budget = Number(input.budget)
    return this.update((s) => {
      const study = s.studies.find((x) => x.id === input.id)
      need(study, 'NOT_FOUND', '没有这个研究。')
      need(Number.isInteger(budget) && budget >= study.used && budget <= MAX_BUDGET, 'INVALID_BUDGET', `额度需要在已用 ${study.used} 次到 ${MAX_BUDGET} 次之间。`)
      study.budget = budget
      study.updatedAt = now()
      return study
    })
  }

  /** Remove the study index only. Samples and reports stay in the library. */
  async removeStudy(input) {
    need(input.confirmDelete === true, 'DELETE_CONFIRMATION', '请明确确认删除这个研究。')
    return this.update((s) => {
      const at = s.studies.findIndex((x) => x.id === input.id)
      need(at >= 0, 'NOT_FOUND', '没有这个研究。')
      s.studies.splice(at, 1)
      return { removed: input.id }
    })
  }

  /** Link an existing batch (reused snapshot) to a study, at no cost. */
  async attach(studyId, batchId) {
    return this.update((s) => touch(s, studyId, batchId, 'batches'))
  }

  /** Remember which panel conversations belong to a study. */
  async linkChat(studyId, sessionId, patch = {}) {
    return this.update((s) => {
      const study = s.studies.find((x) => x.id === studyId)
      need(study, 'NOT_FOUND', '没有这个研究。')
      const at = study.chats.findIndex((c) => c.sessionId === sessionId)
      const base = at >= 0 ? study.chats[at] : { sessionId, title: '新对话', createdAt: Date.now(), turns: 0 }
      const next = { ...base, ...patch, sessionId, updatedAt: Date.now() }
      if (at >= 0) study.chats[at] = next
      else study.chats.unshift(next)
      study.chats = study.chats.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40)
      study.updatedAt = now()
      return next
    })
  }

  /**
   * 逐字稿：一条抖音样本的口播变成文字，写回所有含这条作品的采集记录。
   * 视频地址来自一次详情请求（24 小时内取过就复用，不再计费）。
   * 0.4.0 起只由自媒体工作台经宿主接口调用（host-api.js 的 transcribe），雷达对话里不再做。
   */
  async transcribe({ studyId, evidenceId, itemId }, signal) {
    const s0 = await this.state()
    let row = null
    for (const b of s0.batches) for (const r of b.items || []) if ((evidenceId && r.evidenceId === evidenceId) || (!evidenceId && itemId && r.itemId === String(itemId))) row = r
    need(row, 'INVALID_EVIDENCE', '没有这条样本，请用看板或摘要里的 evidenceId。')
    need(['douyin', 'xiaohongshu'].includes(row.platform), 'UNSUPPORTED', '逐字稿只支持抖音和小红书的视频；公众号已经有正文。')
    need(row.platform === 'douyin' || row.form !== 'image', 'UNSUPPORTED', '这是一条图文笔记，没有视频可以转写；正文已经在样本里。')
    const xhs = row.platform === 'xiaohongshu'
    // An upload made in 0.3.x already carries the voice, recognised from the original file.
    if (row.availableContent === 'uploaded' && row.uploadKind === 'video' && row.body) return { evidenceId: row.evidenceId, itemId: row.itemId, cached: true, uploaded: true, lines: row.uploadLines || 0, body: row.body }
    if (row.availableContent === 'transcript' && row.body) return { evidenceId: row.evidenceId, itemId: row.itemId, cached: true, lines: row.body.split('\n').length - 1, body: row.body }
    need(!this.transcribing.has(row.itemId), 'IN_PROGRESS', '这条正在做逐字稿。')
    const env = await this.transcriber.ready()
    need(env.ready, 'TRANSCRIBE_UNAVAILABLE', env.reason)
    this.transcribing.set(row.itemId, { percent: 0, stage: '准备中' })
    try {
      let play = this.playUrls.get(row.itemId)
      if (!play || Date.now() - play.at > (xhs ? 25 * 60_000 : 20 * 3600_000)) {
        await this.collect({ platform: row.platform, kind: 'detail', itemId: row.itemId, studyId, refresh: true, ...(xhs ? { noteType: 'video' } : {}) }, signal)
        play = this.playUrls.get(row.itemId)
      }
      need(play?.url, 'NO_VIDEO_URL', xhs ? '这条笔记没有可用的视频地址（可能是图文笔记或受限视频）。' : '详情里没有可用的视频地址（可能是图文作品或受限视频）。')
      const out = await this.transcriber.run(play.url, { signal, tools: env, onProgress: (p) => this.transcribing.set(row.itemId, p) })
      need(out.lines.length, 'TRANSCRIBE_EMPTY', '这条视频里没有识别出人声（可能只有音乐）。')
      let body = transcriptBody(out.lines)
      await this.update((s) => {
        if (xhs) {
          // Keep what the author wrote under the video; the transcript goes after it.
          let desc = ''
          for (const b of s.batches) for (const r of b.items || []) if (r.platform === 'xiaohongshu' && r.itemId === row.itemId && r.availableContent !== 'transcript' && (r.body?.length || 0) > desc.length) desc = r.body
          if (desc) body = `【笔记正文】\n${desc}\n\n${body}`
        }
        for (const b of s.batches) for (const r of b.items || []) {
          // An upload from 0.3.x is richer than a platform transcript: keep it.
          if (r.platform === row.platform && r.itemId === row.itemId && r.availableContent !== 'uploaded') { r.body = body; r.availableContent = 'transcript'; r.transcribedAt = now() }
        }
      })
      return { evidenceId: row.evidenceId, itemId: row.itemId, lines: out.lines.length, duration: out.duration, body }
    } finally {
      this.transcribing.delete(row.itemId)
    }
  }

  transcribeProgress() {
    return Object.fromEntries(this.transcribing)
  }

  /** Everything the board shows for one study. */
  async studyView(id) {
    const s = await this.state()
    const study = s.studies.find((x) => x.id === id)
    need(study, 'NOT_FOUND', '没有这个研究。')
    const batches = study.batches.map((b) => s.batches.find((x) => x.id === b)).filter(Boolean)
    const seen = new Set()
    const samples = []
    for (const batch of batches) {
      for (const row of batch.items || []) {
        // The same work found by two searches is one sample; keep the newest snapshot.
        const key = row.platform + ':' + row.itemId
        if (seen.has(key)) {
          // A later detail or transcript of the same work carries more text: show that.
          const at = samples.find((x) => x.platform === row.platform && x.itemId === row.itemId)
          if (at && (row.body?.length || 0) > at.bodyLength) Object.assign(at, { excerpt: row.body.slice(0, 160), bodyLength: row.body.length, availableContent: row.availableContent, ...(row.form ? { form: row.form } : {}), ...(row.transcribedAt ? { transcribedAt: row.transcribedAt } : {}) })
          if (at && !at.form && row.form) at.form = row.form
          continue
        }
        seen.add(key)
        // deskBreakdown (set by markBroken on every copy) tells the board this work was broken down in the desk.
        samples.push({ ...row, body: undefined, frames: undefined, uploadCaption: undefined, breakdown: undefined, excerpt: (row.body || '').slice(0, 160), bodyLength: row.body?.length || 0, batchId: batch.id, sampledAt: batch.sampledAt, keyword: batch.keyword })
      }
    }
    const docs = study.documents.map((d) => s.documents.find((x) => x.id === d)).filter(Boolean)
    return {
      study,
      batches: batches.map(({ items, ...b }) => ({ ...b, count: items?.length || 0, keys: (items || []).map((r) => r.platform + ':' + r.itemId) })),
      samples,
      reports: docs.filter((d) => d.kind === 'report'),
      accounts: studyAccounts(s, study),
      pending: batches.filter(blocking).map((b) => b.id),
    }
  }

  async studies() {
    const s = await this.state()
    return [...s.studies]
      .sort((a, b) => (b.updatedAt < a.updatedAt ? -1 : 1))
      .map((x) => ({
        id: x.id, title: x.title, budget: x.budget, used: x.used, origin: x.origin,
        createdAt: x.createdAt, updatedAt: x.updatedAt,
        counts: {
          // Same work found by several searches counts once, as on the board.
          samples: new Set(x.batches.flatMap((b) => (s.batches.find((y) => y.id === b)?.items || []).map((r) => r.platform + ':' + r.itemId))).size,
          accounts: studyAccounts(s, x).length,
        },
        platforms: [...new Set(x.batches.map((b) => s.batches.find((y) => y.id === b)?.platform).filter(Boolean))],
        chats: x.chats.length,
      }))
  }

  /* ───────────── the media desk (插件规划/39c) ───────────── */

  /** One sample in the shape the media desk keeps (see deskSample); null when unknown. */
  async sampleForDesk(evidenceId) {
    return deskSample(await this.state(), evidenceId)
  }

  /** Up to 10 samples at once, in the order asked; unknown ones are left out. */
  async samplesForDesk(evidenceIds) {
    need(Array.isArray(evidenceIds) && evidenceIds.length >= 1 && evidenceIds.length <= 10 && evidenceIds.every((x) => typeof x === 'string'), 'INVALID_INPUT', '一次带 1–10 条样本。')
    const s = await this.state()
    return [...new Set(evidenceIds)].map((id) => deskSample(s, id)).filter(Boolean)
  }

  /** The study whose budget a request about this sample counts against ('' when it is in none). */
  async studyOfSample(evidenceId) {
    // The same study the desk is told the sample belongs to (sample().research).
    return deskSample(await this.state(), evidenceId)?.research?.id || ''
  }

  /**
   * The desk broke this work down: every copy of it remembers where (the board shows 「已拆」
   * and its button opens that breakdown). false when the sample is unknown.
   */
  async markBroken({ evidenceId, deskId } = {}) {
    const id = typeof evidenceId === 'string' ? evidenceId.trim() : ''
    const desk = typeof deskId === 'string' ? deskId.trim() : ''
    need(id && id.length <= 200, 'INVALID_EVIDENCE', '需要样本的 evidenceId。')
    need(desk && desk.length <= 200, 'INVALID_INPUT', '需要工作台里这条拆解的编号。')
    if (!deskSample(await this.state(), id)) return false
    return this.update((s) => {
      const rows = s.batches.flatMap((b) => b.items || [])
      const hit = rows.find((r) => r.evidenceId === id)
      if (!hit) return false
      const at = now()
      for (const r of rows) if (r.platform === hit.platform && String(r.itemId) === String(hit.itemId)) r.deskBreakdown = { deskId: desk, at }
      return true
    })
  }

  /**
   * Breakdowns and topic cards saved by radar 0.3.x and earlier, for the desk to move over once.
   * Breakdowns carry their samples (desk shape) and what they were based on; topic cards are in
   * the shared card format. Free-text topics from 0.1.x have no card and are left out.
   */
  async legacy() {
    const s = await this.state()
    const analyses = s.documents.filter((d) => d.kind === 'analysis').map((d) => {
      const study = d.studyId ? s.studies.find((x) => x.id === d.studyId) : null
      return {
        id: d.id, title: d.title || '', body: d.body || '', breakdown: d.breakdown || null, basis: basisOf(s, d),
        createdAt: d.createdAt || '', research: study ? { id: study.id, title: study.title } : null,
        samples: (d.evidence || []).map((e) => deskSample(s, e.evidenceId)).filter(Boolean),
      }
    })
    const topics = s.documents.filter((d) => d.kind === 'topic' && d.schema && Array.isArray(d.sources)).map((d) => exportTopic(d))
    return { analyses, topics }
  }

  async acknowledge(input) {
    need(
      input.confirmChecked === true,
      'REVIEW_REQUIRED',
      '请先核对服务商请求记录，再标记这条未知结果已检查。标记后不会立即请求。',
    )
    return this.update((s) => {
      const b = s.batches.find((x) => x.id === input.id)
      need(
        b && ['requesting', 'uncertain'].includes(b.status),
        'INVALID_ID',
        '没有这条待核对记录。',
      )
      if (b.status === 'requesting' && Number.isSafeInteger(b.requester?.pid)) {
        let alive = true
        try { process.kill(b.requester.pid, 0) } catch (e) { alive = e.code !== 'ESRCH' }
        need(!alive, 'IN_PROGRESS', '这次采集仍由正在运行的进程处理，请等待结果，不能提前解除保护。')
      }
      b.status = 'reviewed'
      b.reviewedAt = now()
      return { id: b.id, status: b.status }
    })
  }
  /** The full saved text of one sample: the transcript for a Douyin video, the post body otherwise. */
  async sampleBody(evidenceId) {
    const s = await this.state()
    let row = null
    for (const b of s.batches) for (const r of b.items || []) if (r.evidenceId === evidenceId) row = r
    need(row, 'INVALID_EVIDENCE', '没有这条样本。')
    // Prefer the richest copy of the same work (a later detail or transcript).
    for (const b of s.batches) for (const r of b.items || []) if (r.platform === row.platform && r.itemId === row.itemId && (r.body?.length || 0) > (row.body?.length || 0)) row = r
    return {
      evidenceId, platform: row.platform, title: row.title, url: row.url, availableContent: row.availableContent, body: row.body || '', transcribedAt: row.transcribedAt || null,
      // An upload made in 0.3.x: its text (caption, transcript, each shot's time and words) is the body.
      ...(row.availableContent === 'uploaded' ? { uploadKind: row.uploadKind, uploadedAt: row.uploadedAt } : {}),
    }
  }

  /**
   * One collected work, found by its link, for another plugin in this process
   * (see host-api.js). The link either equals a sample's url or names the same
   * work on the same platform. Text comes from the copy with the most of it;
   * picture addresses from the newest copy that has any, because they expire.
   * Samples collected before 0.2.7 have no picture addresses.
   */
  async sourceByUrl(url) {
    const wanted = typeof url === 'string' ? url.trim() : ''
    if (!wanted || wanted.length > 3000) return null
    const s = await this.state()
    const rows = s.batches.flatMap((b) => b.items || [])
    const work = rows.find((r) => r.url === wanted) || workFromURL(wanted)
    if (!work) return null
    const same = (r) => r.platform === work.platform && String(r.itemId).toLowerCase() === String(work.itemId).toLowerCase()
    const copies = rows.filter(same)
    if (!copies.length) return null
    let best = copies[0]
    // Later copies win a tie: a transcript is written to every copy of the work.
    for (const r of copies) if ((r.body?.length || 0) >= (best.body?.length || 0)) best = r
    const newest = [...copies].reverse()
    const images = (newest.find((r) => Array.isArray(r.images) && r.images.length)?.images || [])
      .map((x) => imageURL(x, 'xiaohongshu')).filter(Boolean).slice(0, 9)
    const cover = imageURL(newest.find((r) => typeof r.cover === 'string' && r.cover)?.cover, 'douyin')
    const text_ = typeof best.body === 'string' ? best.body : ''
    return {
      platform: best.platform,
      itemId: best.itemId,
      title: String(best.title || copies.find((r) => r.title)?.title || '').slice(0, 3000),
      author: String(best.author?.name || copies.find((r) => r.author?.name)?.author.name || ''),
      form: best.platform === 'douyin' ? 'video' : best.platform === 'xiaohongshu' ? best.form || copies.find((r) => r.form)?.form || '' : '',
      spoken: spokenRead(best),
      text: text_.slice(0, 8000),
      images,
      cover,
    }
  }

  /**
   * A fresh openable link for a 小红书 note (插件规划 · 工作台 0.5): the browser shows a note only
   * with the xsec_token a search hands out, and tokens go stale. Any copy that already carries
   * one is returned at no cost (`cached`); otherwise the note's title is searched once (charged
   * like any search) and only a result with the same note ID is accepted, so a different note is
   * never swapped in. The new link is written onto every copy of the note.
   *
   * 原帖身份（B）：带 `workId` 调用时先核对它和这条链接是同一条作品，对不上直接拒绝；
   * 结果里也带回 workId，调用方可以再核一次。
   * @returns {Promise<{ url: string, workId: string, itemId: string, cached: boolean, at: string } | { url: '', workId: string, itemId: string, reason: string }>}
   */
  async refreshLink({ url, title = '', force = false, workId = '' } = {}, signal) {
    const work = workFromURL(typeof url === 'string' ? url.trim() : '')
    need(work?.platform === 'xiaohongshu', 'INVALID_URL', '只有小红书笔记需要换链接。')
    const expected = workIdOf(work)
    need(!workId || String(workId) === expected, 'WORK_MISMATCH', '换新链接只认同一条作品：给的作品身份和这条链接不是同一篇。')
    const id = String(work.itemId).toLowerCase()
    const s = await this.state()
    const copies = s.batches.flatMap((b) => b.items || []).filter((r) => r.platform === 'xiaohongshu' && String(r.itemId).toLowerCase() === id)
    const tokened = (u) => /[?&]xsec_token=[^&]{8,}/.test(String(u || ''))
    const given = String(url)
    if (!force) {
      const have = [...copies].reverse().find((r) => tokened(r.url))
      if (have && have.url !== given) return { url: have.url, workId: expected, itemId: work.itemId, cached: true, at: have.linkAt || '' }
    }
    const q = String(title || copies.find((r) => r.title)?.title || '').replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!q) return { url: '', workId: expected, itemId: work.itemId, reason: '不知道这篇笔记的标题，没法搜到它。请在小红书 App 里分享这篇，把链接贴进来。' }
    const batch = await this.collect({ platform: 'xiaohongshu', kind: 'search', keyword: q, sort: 'general', period: 'all', refresh: true }, signal)
    // Only the same work may be swapped in — never another note that happens to rank for the title.
    const hit = (batch.items || []).find((r) => workIdOf({ platform: 'xiaohongshu', itemId: r.itemId }) === expected && tokened(r.url))
    if (!hit) return { url: '', workId: expected, itemId: work.itemId, reason: '按标题搜了一次，没搜到同一篇（可能被删、设了仅自己可见，或标题改了）。请在小红书 App 里分享这篇，把链接贴进来。' }
    const at = now()
    await this.update((st) => {
      for (const b of st.batches) for (const r of b.items || []) if (r.platform === 'xiaohongshu' && String(r.itemId).toLowerCase() === id) { r.url = hit.url; r.linkAt = at }
    })
    return { url: hit.url, workId: expected, itemId: work.itemId, cached: false, at }
  }

  async read(id) {
    const s = await this.state()
    const value = [...s.batches, ...s.documents, ...s.accounts].find(
      (x) => x.id === id,
    )
    need(value, 'NOT_FOUND', '没有找到这条记录。')
    return value
  }
  async save(input) {
    const kind = input.kind
    // Breakdowns and topic cards are made in the media desk since 0.4.0 (插件规划/39c).
    need(
      ['report', 'account'].includes(kind),
      'INVALID_KIND',
      kind === 'analysis' || kind === 'topic'
        ? '拆解和选题卡在「自媒体工作台」里做，雷达不再保存。请用户点样本的「拆解」，或用「去工作台出选题」。'
        : '保存类型应为调研报告或对标账号。',
    )
    const studyId = typeof input.studyId === 'string' ? input.studyId : ''
    const title = text(input.title, 200, '标题'),
      body = text(input.body, 16000, '分析正文'),
      evidence = input.evidence
    need(
      Array.isArray(evidence) &&
        evidence.length > 0 &&
        evidence.length <= 50 &&
        evidence.every((x) => typeof x === 'string'),
      'EVIDENCE_REQUIRED',
      '请引用 1–50 个已采集作品的 evidenceId。',
    )
    return this.update((s) => {
      const rows = s.batches.flatMap((x) => x.items || []),
        sources = evidence.map((id) => {
          const row = rows.find((x) => x.evidenceId === id)
          need(
            row,
            'INVALID_EVIDENCE',
            '引用必须来自当前资料库中的真实采集记录。',
          )
          return {
            evidenceId: row.evidenceId,
            url: row.url,
            title: row.title,
            platform: row.platform,
          }
        })
      const fingerprint = hash({
        kind,
        title,
        body,
        evidence: [...evidence].sort(),
      })
      const existing = [...s.documents, ...s.accounts].find(
        (x) => x.fingerprint === fingerprint,
      )
      if (existing) return { ...existing, duplicate: true }
      need(
        s.documents.length + s.accounts.length < 2000,
        'LIBRARY_FULL',
        '资料库已达到 2000 条，请导出需要保留的内容，再删除旧记录。',
      )
      const doc = {
        id: `${kind}-${randomUUID()}`,
        kind,
        title,
        body,
        evidence: sources,
        createdAt: now(),
        fingerprint,
        status: 'saved',
        analysisOrigin: 'user-or-assistant; not a platform fact',
        ...(studyId ? { studyId } : {}),
      }
      // Before 0.4.0 accounts were linked under the study's documents; studyAccounts reads both.
      if (studyId) touch(s, studyId, doc.id, kind === 'account' ? 'accounts' : 'documents')
      if (kind === 'account') {
        const row = rows.find((x) => x.evidenceId === evidence[0])
        need(
          row.author.id,
          'AUTHOR_UNKNOWN',
          '这条来源缺少作者 ID，不能建立对标账号。',
        )
        doc.platform = row.platform
        doc.account = { ...row.author }
        doc.tracking = 'manual'
        s.accounts.push(doc)
      } else s.documents.push(doc)
      return doc
    })
  }
  async remove(input) {
    need(input.confirmDelete === true, 'DELETE_CONFIRMATION', '请明确确认删除这条本地记录；需要保留时先导出。')
    return this.update((s) => {
      const group = ['batches', 'documents', 'accounts'].find((key) => s[key].some((x) => x.id === input.id))
      need(group, 'NOT_FOUND', '没有找到这条记录。')
      const value = s[group].find((x) => x.id === input.id)
      need(!['requesting', 'uncertain'].includes(value.status), 'REQUEST_UNRESOLVED', '请先核对这次请求的结果，不能删除仍在处理或结果未知的记录。')
      if (group === 'batches') {
        const ids = new Set(value.items.map((x) => x.evidenceId))
        need(![...s.documents, ...s.accounts].some((x) => x.evidence.some((e) => ids.has(e.evidenceId))), 'EVIDENCE_IN_USE', '这条采集被报告、选题或账号引用。请先处理引用它的记录。')
      }
      s[group] = s[group].filter((x) => x.id !== input.id)
      return { removed: input.id }
    })
  }
  async export(id) {
    const item = await this.read(id),
      s = await this.state(),
      lines = [
        `# ${plain(item.title || item.keyword || '采集快照')}`,
        '',
        `记录：${item.id}`,
        `时间：${item.sampledAt || item.createdAt || item.startedAt}`,
        '',
      ]
    if (item.items) {
      lines.push(
        '这是接口返回的单页样本，不是全平台爆款排名。',
        '',
        '| 作品 | 作者 | 点赞 | 评论 | 收藏 | 来源 |',
        '|---|---|---:|---:|---:|---|',
      )
      for (const r of item.items)
        lines.push(
          `| ${plain(cell(r.title))} | ${plain(cell(r.author.name))} | ${cell(r.metrics.likes)} | ${cell(r.metrics.comments)} | ${cell(r.metrics.collects)} | ${markdownURL(r.url)} |`,
        )
      lines.push('', ...(item.warnings || []))
    } else {
      lines.push(
        '以下为用户或助手的分析判断，需结合来源核实。',
        '',
        plain(item.body),
        '',
        '## 证据',
      )
      for (const e of item.evidence || []) {
        const batch = s.batches.find((b) =>
          (b.items || []).some((r) => r.evidenceId === e.evidenceId),
        )
        lines.push(
          `- ${plain(e.title)} — ${markdownURL(e.url)}（采集：${batch?.sampledAt || '未知'}；证据：${e.evidenceId}）`,
        )
      }
    }
    const markdown = lines.join('\n') + '\n',
      html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escapeHTML(item.title || '爆款雷达')}</title><style>body{font:16px/1.7 system-ui;max-width:960px;margin:40px auto;padding:20px;white-space:pre-wrap;overflow-wrap:anywhere}</style><body>${escapeHTML(markdown)}</body></html>`
    const out = join(this.directory, 'exports')
    await mkdir(out, { recursive: true, mode: 0o700 })
    need(
      !(await lstat(out)).isSymbolicLink(),
      'UNSAFE_PATH',
      '导出目录不能是符号链接。',
    )
    const base = join(out, `${item.id}-${randomUUID().slice(0, 8)}`)
    await writeFile(base + '.md', markdown, { flag: 'wx', mode: 0o600 })
    await writeFile(base + '.html', html, { flag: 'wx', mode: 0o600 })
    return {
      markdownPath: base + '.md',
      htmlPath: base + '.html',
      sourceUnchanged: true,
    }
  }
  async dispatch(input, signal) {
    need(
      input && typeof input === 'object' && !Array.isArray(input),
      'INVALID_INPUT',
      '无法识别请求。',
    )
    if (signal?.aborted) {
      const e = new Error('Operation cancelled before submission')
      e.name = 'AbortError'; e.requestState = 'not_submitted'; throw e
    }
    if (input.op === 'status') return this.status()
    if (input.op === 'collect') return this.collect(input, signal)
    if (input.op === 'read') return this.read(text(input.id, 100, '记录 ID'))
    if (input.op === 'sample-body') return this.sampleBody(text(input.evidenceId, 200, '证据 ID'))
    if (input.op === 'save') return this.save(input)
    if (input.op === 'export')
      return this.export(text(input.id, 100, '记录 ID'))
    if (input.op === 'acknowledge') return this.acknowledge(input)
    if (input.op === 'remove') return this.remove(input)
    if (input.op === 'studies') return this.studies()
    if (input.op === 'study') return this.studyView(text(input.id, 100, '研究 ID'))
    if (input.op === 'study-create') return this.createStudy(input)
    if (input.op === 'study-rename') return this.renameStudy(input)
    if (input.op === 'study-budget') return this.setBudget(input)
    if (input.op === 'study-remove') return this.removeStudy(input)
    if (input.op === 'transcribe-progress') return this.transcribeProgress()
    // The page's 「拆解」 and 「去工作台出选题」 hand these to the media desk.
    if (input.op === 'sample-for-desk') return this.sampleForDesk(text(input.evidenceId, 200, '证据 ID'))
    if (input.op === 'samples-for-desk') return this.samplesForDesk(input.evidenceIds)
    need(false, 'INVALID_OPERATION', '无法识别这项操作。')
  }
}
