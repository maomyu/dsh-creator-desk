/**
 * 自媒体工作台的资料：选题箱、稿子（带版本）、排期、我的作品和复盘规则。
 *
 * One JSON file, written atomically under one in-process queue. The desk is a
 * single-person tool; the radar's card is copied in, never referenced, so a
 * topic deleted in the radar does not break a draft here.
 */
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { referenceKey, remakeInputKey, videoAudioSources } from '../remake-data.js'
import { THEMES } from '../publish/themes.js'
import { filmPoster } from '../film-poster.js'
import { isXhsShortLink, xhsNoteId } from '../xhs-links.js'
import { draftSourceLink } from '../source-link.js'
import { BODY_KEYS, FORMS_OF, LOOKS, NEW_WAYS, PACKS, PICTURE_DEFAULT, WAYS, bodyKey, clampPictures, pictureCount, cleanPlan, editVersionToken, formOfKey, kindOf, packageKey, platformOfKey, referencePlanError, suggestForm, suggestWay, versionMark } from '../flow.js'
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'

/** Pictures a draft owns, by role. Files live in <data>/media/<draftId>/. */
export const MEDIA_ROLES = { cover: '封面', page: '图文页', inline: '正文配图', shot: '分镜画面', video: '成片', asset: '本地素材', spare: '备用素材', take: '录好的口播', lookref: '画风参考图' }
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' }
export function sniffMedia(buf) {
  if (!buf || buf.length < 12) return ''
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.toString('ascii', 4, 8) === 'ftyp') return buf.toString('ascii', 8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  return ''
}

export class DeskError extends Error {
  constructor(code, message) { super(message); this.code = code }
}
export const need = (ok, code, message) => { if (!ok) throw new DeskError(code, message) }

import { PLATFORMS } from '../platforms.js'
export const MODES = { replicate: '复刻', imitate: '仿写', rewrite: '改写', original: '原创' }
const now = () => new Date().toISOString()
/** 判断「磁盘上的文件还是不是我记得的那一份」用的指纹，读写两边取同一套。 */
const revisionOf = (info) => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
const str = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '')
const list = (v, n, max) => (Array.isArray(v) ? v : []).map((x) => str(x, max)).filter(Boolean).slice(0, n)
const empty = () => ({ version: 1, ideas: [], drafts: [], schedule: [], works: [], rules: [], prefs: {} })
const MAX_VERSIONS = 40

/** Accept a topic card from the radar (插件规划/39a, schema 1). Text and links only. */
export function cleanTopic(card) {
  need(card && typeof card === 'object' && card.schema === 1, 'BAD_TOPIC', '这张选题卡的格式无法识别，请更新爆款雷达。')
  const sources = (Array.isArray(card.sources) ? card.sources : []).slice(0, 10).map((s) => {
    let url = ''
    try { const u = new URL(String(s.url)); if (u.protocol === 'https:' && !u.username && !u.password) url = u.href } catch {}
    const b = s.breakdown && typeof s.breakdown === 'object' ? s.breakdown : null
    return {
      platform: PLATFORMS[s.platform] ? s.platform : '', url, title: str(s.title, 200), author: str(s.author, 80),
      tags: list(s.tags, 6, 20), sampledAt: str(s.sampledAt, 40),
      ...(s.form === 'video' || s.form === 'image' ? { form: s.form } : {}), ...(typeof s.spoken === 'boolean' ? { spoken: s.spoken } : {}),
      breakdown: b && ['hook', 'rhythm', 'proof', 'ending'].every((k) => typeof b[k] === 'string' && b[k].trim())
        ? { hook: str(b.hook, 400), rhythm: str(b.rhythm, 400), proof: str(b.proof, 400), ending: str(b.ending, 400) } : null,
    }
  })
  return {
    radarId: str(card.id, 100), title: str(card.title, 80), headlines: list(card.headlines, 3, 60), hook: str(card.hook, 200),
    outline: list(card.outline, 6, 160), materials: list(card.materials, 8, 120),
    platform: PLATFORMS[card.platform] ? card.platform : 'douyin', reason: str(card.reason, 800), sources,
    research: card.research && typeof card.research === 'object' ? { id: str(card.research.id, 100), title: str(card.research.title, 40) } : null,
  }
}

/** A sample handed over by the radar (插件规划/39c), kept as the breakdown's evidence. */
export function cleanSample(x = {}) {
  let url = ''
  try { const u = new URL(String(x.url)); if (u.protocol === 'https:' && !u.username && !u.password) url = u.href } catch {}
  const m = x.metrics && typeof x.metrics === 'object' ? x.metrics : {}
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : null)
  return {
    evidenceId: str(x.evidenceId, 200), platform: PLATFORMS[x.platform] ? x.platform : '', itemId: str(String(x.itemId ?? ''), 80), url,
    title: str(x.title, 300), author: str(typeof x.author === 'object' ? x.author?.name : x.author, 80),
    form: x.form === 'video' || x.form === 'image' ? x.form : '',
    metrics: { likes: num(m.likes), comments: num(m.comments), collects: num(m.collects), shares: num(m.shares) },
    tags: list(x.tags, 6, 20), text: str(x.text, 12000), spoken: x.spoken === true, sampledAt: str(x.sampledAt, 40),
    research: x.research && typeof x.research === 'object' ? { id: str(x.research.id, 100), title: str(x.research.title, 40) } : null,
  }
}

/** The body a draft carries for one platform. */
function cleanBody(key, input = {}) {
  const platform = platformOfKey(key)
  const form = formOfKey(key)
  const base = {
    title: str(input.title, 80), headlines: list(input.headlines, 5, 60), hook: str(input.hook, 300),
    coverText: str(input.coverText, 60), hashtags: list(input.hashtags, 12, 30).map((t) => t.replace(/^#+/, '')),
    notes: list(input.notes, 10, 300),
  }
  if (form === 'video') {
    return { ...base, body: str(input.body, 2000), shots: (Array.isArray(input.shots) ? input.shots : []).slice(0, 12).map((s) => ({
      time: str(s?.time, 20), frame: str(s?.frame, 30), visual: str(s?.visual, 200), line: str(s?.line, 400),
    })).filter((s) => s.line || s.visual) }
  }
  if (form === 'note') {
    return { ...base, body: str(input.body, 2000), pages: (Array.isArray(input.pages) ? input.pages : []).slice(0, 18).map((p) => ({
      heading: str(p?.heading, 40), text: str(p?.text, 300), ...(p?.cover === true ? { cover: true } : {}),
    })).filter((p) => p.heading || p.text) }
  }
  return { ...base, digest: str(input.digest, 120), markdown: str(input.markdown, 60000) }
}

/** The assistant's style directions: 2–3, each with a name, why it fits, swatches and a full prompt. */
export function cleanDirections(raw) {
  return (Array.isArray(raw) ? raw : []).slice(0, 3).map((x) => ({
    name: str(x?.name, 20), why: str(x?.why, 120), prompt: str(x?.prompt, 600),
    colors: (Array.isArray(x?.colors) ? x.colors : []).map((c) => String(c).trim()).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 4),
  })).filter((x) => x.name && x.prompt)
}

function editVideoLines(value, shots = []) {
  const text = String(value || '').replace(/\r\n?/g, '\n').trim()
  if (!text) return shots.filter(shot => shot.visual).map(shot => ({ ...shot, line: '' }))
  need(text.length <= 4800, 'SCRIPT_TOO_LONG', '旁白超过 4800 字，请在保存前缩短。')
  const lines = text.split(/\n[^\S\n]*\n+/u).flatMap(paragraph => {
    const blocks = []
    let part = paragraph.trim()
    while (part.length > 400) {
      const edge = part.slice(0, 400).search(/[^。！？；\n]*$/u)
      const end = edge > 160 ? edge : 400
      blocks.push(part.slice(0, end).trim())
      part = part.slice(end).trimStart()
    }
    if (part) blocks.push(part)
    return blocks
  })
  need(lines.length <= 12, 'SCRIPT_TOO_LONG', '旁白最多 12 段，段落用空行分开。')
  const spoken = shots.filter(shot => shot.line)
  if (spoken.length === lines.length) {
    let index = 0
    return shots.map(shot => shot.line ? { ...shot, line: lines[index++] } : shot)
  }
  return lines.map(line => {
    const index = spoken.findIndex(shot => shot.line === line)
    const original = index >= 0 ? spoken.splice(index, 1)[0] : null
    return { ...original, line }
  })
}

function wordCount(key, body) {
  const form = formOfKey(key)
  const t = form === 'video' ? body.shots.map((s) => s.line).join('')
    : form === 'note' ? body.body + body.pages.map((p) => p.heading + p.text).join('')
      : body.markdown
  return [...t.replace(/\s/g, '')].length
}

function blankDraft({ ideaId = '', title, platform, source = null, link }) {
  const at = now()
  return {
    id: 'draft-' + randomUUID(), ideaId, title, topicTitle: title, mode: '', platform, source,
    ...(link ? { link } : {}),
    versions: Object.fromEntries(BODY_KEYS.map((key) => [key, []])),
    current: Object.fromEntries(BODY_KEYS.map((key) => [key, -1])),
    kinds: {}, finals: {}, looks: {}, plans: {}, packs: {}, jobs: {}, videos: {}, refs: {},
    similarity: null, check: null, cover: null, media: [], video: null, packages: [], chats: [],
    createdAt: at, updatedAt: at,
  }
}

export class DeskStoreCore {
constructor(directory) {
    need(isAbsolute(directory || ''), 'BAD_DIRECTORY', '自媒体工作台需要一个绝对存储目录。')
    this.directory = directory
    this.queue = Promise.resolve()
  }
async root() {
    if (this._root) return this._root
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    need(!(await lstat(this.directory)).isSymbolicLink(), 'UNSAFE_PATH', '存储目录不能是符号链接。')
    this._root = await realpath(this.directory)
    return this._root
  }
  #snapshot
  #reading

  // Return detached views. Queries in the same burst share just the disk read
  // and parse. A new request still checks for a replacement by another writer.
  async load(select = state => state) {
    if (!this.#reading) {
      const reading = this.#readSnapshot().then(snapshot => {
        if (this.#reading === reading && this.#snapshot !== snapshot) {
          this.#snapshot = snapshot
          this.indexSessions(snapshot.state)
        }
        return snapshot.state
      }).finally(() => { if (this.#reading === reading) this.#reading = undefined })
      this.#reading = reading
    }
    return structuredClone(select(await this.#reading))
  }

  async #readSnapshot() {
    const file = join(await this.root(), 'desk.json')
    try {
      const info = await stat(file, { bigint: true })
      const revision = revisionOf(info)
      if (this.#snapshot?.revision === revision) return this.#snapshot
      const s = JSON.parse(await readFile(file, 'utf8'))
      need(s?.version === 1, 'BAD_STATE', '工作台资料无法识别，请保留原文件后恢复备份。')
      const state = { ...empty(), ...s }
      state.drafts.forEach(upgradeDraft)
      return { revision, state }
    } catch (e) {
      if (e.code === 'ENOENT') return { state: empty() }
      throw e
    }
  }

  /**
   * 刚写完的文件就是磁盘上的内容，直接当快照记着：紧接着的读（写回执、下一次轮询）不必再读回整份文件。
   * 只有当目标文件确实还是我们刚 rename 上去的那一个（同 inode、同大小、同 mtime）才记，被别人换过就当没写。
   */
  async #snapshotAfterWrite(file, written, state) {
    try {
      const info = await stat(file, { bigint: true })
      if (info.ino !== written.ino || info.size !== written.size || info.mtimeNs !== written.mtimeNs) return undefined
      return { revision: revisionOf(info), state: structuredClone(state) }
    } catch {
      return undefined
    }
  }
get remake() {
    return {
      update: (fn) => this.update(fn),
      load: () => this.load(),
      addMedia: (...args) => this.addMedia(...args),
      recoverFilm: (...args) => this.recoverFilm(...args),
      noteVideo: (...args) => this.noteVideo(...args),
    }
  }
update(fn) {
    const run = this.queue.then(async () => {
      const s = await this.load()
      const result = await fn(s)
      const root = await this.root()
      const tmp = join(root, `.desk-${randomUUID()}.tmp`)
      try {
        await writeFile(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
        const written = await stat(tmp, { bigint: true })
        await rename(tmp, join(root, 'desk.json'))
        this.#snapshot = await this.#snapshotAfterWrite(join(root, 'desk.json'), written, s)
        this.#reading = undefined
        this.indexSessions(s)
        try { this.onChange?.(s) } catch {}
      } finally {
        await rm(tmp, { force: true })
      }
      return result
    })
    this.queue = run.catch(() => {})
    return run
  }
}


/**
 * Drafts written before forms existed: fill in the new fields in place.
 * Nothing is moved or renamed, so an older version of the plugin still reads the file.
 */
function upgradeDraft(d) {
  d.versions ||= {}
  d.current ||= {}
  for (const k of BODY_KEYS) { d.versions[k] ||= []; if (!Number.isInteger(d.current[k])) d.current[k] = d.versions[k].length - 1 }
  for (const f of ['kinds', 'finals', 'looks', 'plans', 'packs', 'jobs', 'videos', 'refs', 'origins', 'pageSessions']) if (!d[f] || typeof d[f] !== 'object') d[f] = {}
  if (d.videoJob && !d.jobs.douyin) d.jobs.douyin = d.videoJob
  if (d.video && !d.videos.douyin) d.videos.douyin = d.video
  return d
}

/** 旁白的全部版本：旧的在前，同一文件不重复，最多 12 版。 */
export function narrationHistory(audio = {}, next) {
  const list = Array.isArray(audio.narrations) ? audio.narrations.filter((x) => x?.file) : []
  if (audio.narration?.file && !list.some((x) => x.file === audio.narration.file)) list.push(audio.narration)
  const kept = list.filter((x) => x.file !== next.file)
  kept.push(next)
  return kept.slice(-12)
}

function sentencesOf(form, body) {
  const raw = form === 'video' ? body.shots.map((s) => s.line)
    : form === 'note' ? [body.body, ...body.pages.map((p) => p.text)]
      : [body.markdown]
  return [body.title, body.hook, ...raw].join('\n').split(/[\n。！？!?；;]/).map((x) => x.trim()).filter((x) => [...x].length >= 6)
}

/** Longest common substring (characters), small inputs only. */
export function longestShared(a, b) {
  const x = [...a.replace(/\s/g, '')], y = [...b.replace(/\s/g, '')]
  let best = 0, end = 0
  let prev = new Array(y.length + 1).fill(0)
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array(y.length + 1).fill(0)
    for (let j = 1; j <= y.length; j++) {
      if (x[i - 1] === y[j - 1]) {
        cur[j] = prev[j - 1] + 1
        if (cur[j] > best) { best = cur[j]; end = i }
      }
    }
    prev = cur
  }
  return x.slice(end - best, end).join('')
}

/**
 * Suggested text for the first turn of a conversation, editable in the native composer.
 */
export function kickoffOf(d) {
  if (!d || d.kind === 'desk') return ''
  const title = String(d.title || '').slice(0, 24)
  // The original link goes whole (every ?xsec_token…): it shows in the conversation, opens in the
  // right-hand tab, and the assistant reads the same post the user saw.
  const tail = (url) => (url ? `\n原链接：${url}` : '')
  if (d.kind === 'study') {
    const url = d.sample?.url || ''
    if (d.breakdown) return `「${title}」这条已经拆完了，接下来可以做什么？${tail(url)}`
    return d.sample?.form === 'image'
      ? `拆解「${title}」这条图文：先请我上传原图，我跳过的话再按正文拆${tail(url)}`
      : `拆解「${title}」这条：先请我上传原视频，我跳过的话再按文字拆${tail(url)}`
  }
  const url = d.source?.sources?.find((x) => x.url)?.url || d.link || ''
  // Written already, or talked about before 0.4 (the guide carries that gist): carry on.
  const written = Object.values(d.current || {}).some((n) => n >= 0)
  if (written || (d.chats || []).length || d.earlier) return `接着写「${title}」：先说说现在写到哪了，下一步做什么${tail(url)}`
  return (d.source ? `写这篇：「${title}」（来自爆款雷达的选题卡）` : d.link ? `写这篇：「${title}」（参考我记下的链接）` : `写这篇：「${title}」`) + tail(url)
}

export { IMAGE_TYPES, VIDEO_TYPES, now, str, list, empty, MAX_VERSIONS, cleanBody, editVideoLines, wordCount, blankDraft, upgradeDraft, sentencesOf }

export { PLATFORMS }
