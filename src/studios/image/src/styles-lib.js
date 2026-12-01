/**
 * Image style skills.
 *
 * A style is an ordinary agent skill folder under ~/.agents/skills (or a
 * project's .agents/skills) whose frontmatter carries `metadata.kind:
 * image-style`. The skill stays the single source of truth: the workbench
 * panel and the conversation tools both read the same files. Style skills set
 * `disable-model-invocation: true` so hundreds of them never crowd the
 * session skill catalog; the agent finds them through `image_styles` instead.
 */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const STYLE_KIND = 'image-style'
export const STYLE_PREFIX = 'style-'
export const MAX_STYLE_REFS = 6
export const RATIOS = ['1:1', '3:4', '4:3', '4:5', '9:16', '16:9', '2:3', '3:2', '21:9']
export const PROVIDER_IDS = ['seedream', 'minimax', 'qwen', 'fal']

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const MAX_SKILL_BYTES = 256 * 1024
const MAX_IMAGE_BYTES = 12 * 1024 * 1024

export function agentsHome() {
  const env = String(process.env.DSH_AGENTS_HOME || '').trim()
  if (env) return resolve(env.replace(/^~(?=$|[\\/])/u, homedir()))
  return join(homedir(), '.agents')
}

export function userSkillsDir() {
  return join(agentsHome(), 'skills')
}

/* ───────────── frontmatter ───────────── */

let yamlModule
async function yaml() {
  if (yamlModule !== undefined) return yamlModule
  try {
    yamlModule = await import('yaml')
  } catch {
    yamlModule = null
  }
  return yamlModule
}

export async function parseFrontmatter(text) {
  const source = String(text || '').replace(/^﻿/u, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u.exec(source)
  if (!match) return null
  const lib = await yaml()
  const data = lib ? lib.parse(match[1]) : parseYamlSubset(match[1])
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  return { data, body: match[2] }
}

async function stringifyYaml(value) {
  const lib = await yaml()
  if (lib) return lib.stringify(value, { lineWidth: 0 }).trimEnd()
  return emitYamlSubset(value)
}

/* Fallback for hosts without the yaml package: block mappings, block
   sequences, flow sequences ([a, b]) and quoted/plain scalars — exactly what
   skill frontmatter uses. */
function scalar(raw) {
  const value = raw.trim()
  if (value === '') return null
  if (value.startsWith('"')) return JSON.parse(value)
  if (value.startsWith("'")) return value.slice(1, -1).replace(/''/gu, "'")
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim()
    return inner ? inner.split(',').map(item => scalar(item)) : []
  }
  if (/^(true|yes|on)$/iu.test(value)) return true
  if (/^(false|no|off)$/iu.test(value)) return false
  if (/^(null|~)$/iu.test(value)) return null
  if (/^-?\d+(\.\d+)?$/u.test(value)) return Number(value)
  return value.replace(/\s+#.*$/u, '')
}

export function parseYamlSubset(text) {
  const lines = String(text).split(/\r?\n/u)
    .map(line => line.replace(/\t/gu, '  '))
    .filter(line => line.trim() && !line.trim().startsWith('#'))
  let index = 0
  const indentOf = line => line.length - line.trimStart().length
  function block(indent) {
    const first = lines[index]
    if (first && first.trimStart().startsWith('- ')) {
      const out = []
      while (index < lines.length && indentOf(lines[index]) === indent && lines[index].trimStart().startsWith('- ')) {
        out.push(scalar(lines[index].trimStart().slice(2)))
        index += 1
      }
      return out
    }
    const out = {}
    while (index < lines.length && indentOf(lines[index]) === indent) {
      const line = lines[index].trim()
      const colon = line.search(/:(\s|$)/u)
      if (colon < 0) throw new Error(`无法解析：${line}`)
      const key = line.slice(0, colon).trim().replace(/^["']|["']$/gu, '')
      const rest = line.slice(colon + 1)
      index += 1
      if (rest.trim()) {
        out[key] = scalar(rest)
      } else if (index < lines.length && indentOf(lines[index]) > indent) {
        out[key] = block(indentOf(lines[index]))
      } else if (index < lines.length && indentOf(lines[index]) === indent && lines[index].trimStart().startsWith('- ')) {
        out[key] = block(indent)
      } else {
        out[key] = null
      }
    }
    return out
  }
  return lines.length ? block(indentOf(lines[0])) : {}
}

function emitYamlSubset(value, indent = '') {
  const lines = []
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue
    if (Array.isArray(item)) {
      lines.push(`${indent}${key}:`)
      for (const entry of item) lines.push(`${indent}  - ${JSON.stringify(entry)}`)
    } else if (item && typeof item === 'object') {
      lines.push(`${indent}${key}:`)
      lines.push(emitYamlSubset(item, indent + '  '))
    } else {
      lines.push(`${indent}${key}: ${typeof item === 'string' ? JSON.stringify(item) : String(item)}`)
    }
  }
  return lines.join('\n')
}

/* ───────────── normalisation ───────────── */

function str(value, max = 400) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function list(value, max = 24, each = 40) {
  if (!Array.isArray(value)) return []
  return value.map(item => str(item, each)).filter(Boolean).slice(0, max)
}

function asRatio(value) {
  const text = str(value, 12).replace(/[：x×/]/gu, ':')
  return /^\d{1,2}:\d{1,2}$/u.test(text) ? text : ''
}

/**
 * Turn raw frontmatter into a style record, or explain why it is not one.
 * Returns { style } for a valid style, { problem } for an image-style skill
 * with a fixable mistake, and null for skills that are not styles at all.
 */
export function styleFromSkill({ data, body, dir, source }) {
  const meta = data?.metadata && typeof data.metadata === 'object' ? data.metadata : null
  if (!meta || meta.kind !== STYLE_KIND) return null
  const name = str(data.name, 64)
  const problems = []
  if (!SKILL_NAME.test(name)) problems.push('name 只能用小写字母、数字和连字符')
  if (!str(data.description)) problems.push('缺少 description')
  const style = meta.style && typeof meta.style === 'object' ? meta.style : {}
  const title = str(style.title, 40) || name.replace(/^style-/u, '')
  const prompt = str(style.prompt, 2000)
  if (!prompt) problems.push('metadata.style.prompt 不能为空')
  const prefer = list(style.prefer, 3, 16).filter(id => PROVIDER_IDS.includes(id))
  const refs = list(style.refs, MAX_STYLE_REFS, 200)
  const badRefs = refs.filter(ref => isAbsolute(ref) || ref.split(/[\\/]/u).includes('..') || !IMAGE_EXT.has(extname(ref).toLowerCase()))
  if (badRefs.length) problems.push(`refs 只能是技能目录内的图片相对路径：${badRefs.join('、')}`)
  const cover = str(style.cover, 200)
  const record = {
    name,
    title,
    category: str(style.category, 16),
    summary: str(style.summary, 160) || str(data.description, 160),
    description: str(data.description, 600),
    tags: list(style.tags, 12, 16),
    prompt,
    negative: str(style.negative, 600),
    ratio: asRatio(style.ratio),
    size: str(style.size, 24),
    prefer,
    refs: badRefs.length ? [] : refs,
    cover: cover && !isAbsolute(cover) && !cover.split(/[\\/]/u).includes('..') ? cover : '',
    version: Number.isInteger(style.version) && style.version > 0 ? style.version : 1,
    author: str(style.author, 40),
    modelInvocable: data['disable-model-invocation'] !== true && data['disable-model-invocation'] !== 'true',
    guide: String(body || '').trim().slice(0, 8000),
    dir,
    source,
  }
  if (problems.length) return { problem: { name: name || basename(dir), dir, source, problems } }
  return { style: record }
}

/** Expand `{subject}` (or append) and attach the negative prompt. */
export function composePrompt(style, subject) {
  const text = String(subject || '').trim()
  if (!style) return text
  let prompt = style.prompt.includes('{subject}')
    ? style.prompt.replaceAll('{subject}', text || '画面主体')
    : [text, style.prompt].filter(Boolean).join('，')
  if (style.negative) prompt += `。避免：${style.negative}`
  return prompt
}

/* ───────────── discovery ───────────── */

function projectRoots(cwd) {
  if (!cwd || !isAbsolute(cwd)) return []
  return [
    { path: join(cwd, '.agents', 'skills'), source: 'project' },
    { path: join(cwd, '.dsh', 'skills'), source: 'project' },
  ]
}

async function readSkillDir(dir, source) {
  const file = await readContainedStyleFile(dir, 'SKILL.md', MAX_SKILL_BYTES)
  if (!file) return null
  const { info, buffer } = file
  let parsed
  try {
    parsed = await parseFrontmatter(buffer.toString('utf8'))
  } catch (error) {
    // Only claim the folder if it looks like ours; other broken skills are not our business.
    if (basename(dir).startsWith(STYLE_PREFIX)) {
      return { problem: { name: basename(dir), dir, source, problems: [`frontmatter 解析失败：${String(error?.message || error).slice(0, 120)}`] } }
    }
    return null
  }
  if (!parsed) return null
  const result = styleFromSkill({ data: parsed.data, body: parsed.body, dir, source })
  if (result?.style) result.style.mtime = info.mtimeMs
  return result
}

export class StyleLibrary {
  constructor({ logger } = {}) {
    this.logger = logger
    this.cache = new Map()
    this.ttl = 4000
  }

  invalidate() {
    this.cache.clear()
  }

  /** All styles visible from `cwd` (project styles shadow user styles by name). */
  async scan(cwd = '') {
    const key = cwd || ''
    const hit = this.cache.get(key)
    if (hit && Date.now() - hit.at < this.ttl) return hit.value
    const roots = [...projectRoots(cwd), { path: userSkillsDir(), source: 'user' }]
    const styles = new Map()
    const problems = []
    for (const root of roots) {
      let entries
      try {
        entries = await readdir(root.path, { withFileTypes: true })
      } catch {
        continue
      }
      const directories = entries.filter(entry => entry.isDirectory() || entry.isSymbolicLink())
      // Limit open files while preserving directory order and project precedence.
      const batchSize = 8
      for (let start = 0; start < directories.length; start += batchSize) {
        const batch = directories.slice(start, start + batchSize)
        const results = await Promise.all(batch.map(entry => readSkillDir(join(root.path, entry.name), root.source)))
        for (const result of results) {
          if (!result) continue
          if (result.problem) {
            problems.push(result.problem)
            continue
          }
          if (!styles.has(result.style.name)) styles.set(result.style.name, result.style)
        }
      }
    }
    const value = {
      styles: [...styles.values()].sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN')),
      problems,
    }
    const at = Date.now()
    // Entries are inserted in refresh order, so the first live entry ends the sweep.
    for (const [workspace, entry] of this.cache) {
      if (at - entry.at < this.ttl) break
      this.cache.delete(workspace)
    }
    this.cache.delete(key)
    this.cache.set(key, { at, value })
    return value
  }

  async get(name, cwd = '') {
    const { styles } = await this.scan(cwd)
    const wanted = String(name || '').trim()
    if (!wanted) return null
    return styles.find(style => style.name === wanted)
      || styles.find(style => style.name === STYLE_PREFIX + wanted)
      || styles.find(style => style.title === wanted)
      || null
  }

  /** Rank styles for a free-text query: title/tag hits beat body hits. */
  async search(query, { cwd = '', tag = '', limit = 8 } = {}) {
    const { styles } = await this.scan(cwd)
    const terms = String(query || '').toLowerCase().split(/[\s,，、]+/u).filter(Boolean)
    const wantedTag = String(tag || '').trim()
    const scored = []
    for (const style of styles) {
      if (wantedTag && !style.tags.includes(wantedTag)) continue
      if (!terms.length) {
        scored.push({ style, score: 0 })
        continue
      }
      const title = `${style.title} ${style.name}`.toLowerCase()
      const tags = `${style.category} ${style.tags.join(' ')}`.toLowerCase()
      const text = `${style.summary} ${style.description} ${style.prompt}`.toLowerCase()
      let score = 0
      for (const term of terms) {
        if (title.includes(term)) score += 6
        if (tags.includes(term)) score += 4
        if (text.includes(term)) score += 1
        // Chinese queries rarely split on spaces; score each character pair too.
        if (term.length > 2 && /[一-鿿]/u.test(term)) {
          for (let i = 0; i < term.length - 1; i += 1) {
            const pair = term.slice(i, i + 2)
            if (title.includes(pair)) score += 1.5
            else if (tags.includes(pair) || text.includes(pair)) score += 0.5
          }
        }
      }
      if (score > 0) scored.push({ style, score })
    }
    scored.sort((a, b) => b.score - a.score || a.style.title.localeCompare(b.style.title, 'zh-Hans-CN'))
    return { total: styles.length, matches: scored.slice(0, Math.max(1, Math.min(30, limit))).map(item => item.style) }
  }

  async categories(cwd = '') {
    const { styles } = await this.scan(cwd)
    const counts = new Map()
    for (const style of styles) {
      const key = style.category || ''
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    return [...counts.entries()]
      .sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN')))
      .map(([name, count]) => ({ name, count }))
  }

  async tags(cwd = '') {
    const { styles } = await this.scan(cwd)
    const counts = new Map()
    for (const style of styles) for (const tag of style.tags) counts.set(tag, (counts.get(tag) || 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([tag, count]) => ({ tag, count }))
  }
}

/* ───────────── style assets ───────────── */

function insideDir(dir, rel) {
  if (typeof dir !== 'string' || typeof rel !== 'string' || !dir || !rel || rel.includes('\0')) return null
  const full = resolve(dir, rel)
  const back = relative(dir, full)
  if (!back || back === '..' || back.startsWith('..' + sep) || isAbsolute(back)) return null
  return full
}

/** A style may link to images inside itself, but never read outside its real directory. */
async function readContainedStyleFile(dir, rel, limit, maxRead = 0) {
  const full = insideDir(dir, rel)
  if (!full) return null
  let handle
  try {
    const root = await realpath(dir), canonical = await realpath(full)
    if (!insideDir(root, relative(root, canonical))) return null
    handle = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const info = await handle.stat()
    if (!info.isFile() || info.size <= 0 || info.size > limit) return null
    if (maxRead > 0 && info.size > maxRead) {
      const bytes = Buffer.alloc(maxRead)
      let length = 0
      while (length < maxRead) {
        const { bytesRead } = await handle.read(bytes, length, maxRead - length, length)
        if (!bytesRead) break
        length += bytesRead
      }
      return { buffer: bytes.subarray(0, length), info, path: canonical, partial: true }
    }
    // Bound reads even if another process grows the file after stat.
    const bytes = Buffer.alloc(info.size + 1)
    let length = 0
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > info.size || length > limit) return null
    return { buffer: bytes.subarray(0, length), info, path: canonical, partial: false }
  } catch { return null }
  finally { await handle?.close().catch(() => {}) }
}

function styleImageMime(bytes, totalSize = bytes.length) {
  // Header checks identify supported image bytes; the extension is never trusted.
  if (bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0) return 'image/png'
  if (bytes.length >= 12 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    for (let at = 2; at + 4 <= bytes.length;) {
      if (bytes[at] !== 255) return ''
      const marker = bytes[at + 1]
      if (marker === 255) { at++; continue }
      if (marker === 1 || (marker >= 208 && marker <= 216)) { at += 2; continue }
      if (marker === 217 || marker === 218) return ''
      const size = bytes.readUInt16BE(at + 2)
      if (size < 2 || at + 2 + size > bytes.length) return ''
      if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) return size >= 8 && bytes.readUInt16BE(at + 5) > 0 && bytes.readUInt16BE(at + 7) > 0 ? 'image/jpeg' : ''
      at += 2 + size
    }
  }
  if (bytes.length >= 24 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) + 8 === totalSize && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))) return 'image/webp'
  return ''
}

export async function readStyleImage(style, rel, previewFile = false) {
  if (previewFile) {
    const head = await readContainedStyleFile(style?.dir, rel, MAX_IMAGE_BYTES, 65536)
    if (!head) return ''
    const headMime = styleImageMime(head.buffer, head.info.size)
    if (headMime) return 'api/file?path=' + encodeURIComponent(head.path) + '&v=' + head.info.mtimeMs
    if (!head.partial || !(head.buffer.length >= 3 && head.buffer[0] === 255 && head.buffer[1] === 216 && head.buffer[2] === 255)) return ''
  }
  const file = await readContainedStyleFile(style?.dir, rel, MAX_IMAGE_BYTES)
  if (!file) return ''
  const mime = styleImageMime(file.buffer)
  if (!mime) return ''
  if (previewFile) return 'api/file?path=' + encodeURIComponent(file.path) + '&v=' + file.info.mtimeMs
  return `data:${mime};base64,${file.buffer.toString('base64')}`
}

export async function styleRefImages(style) {
  const out = []
  for (const rel of style?.refs || []) {
    const url = await readStyleImage(style, rel)
    if (url) out.push(url)
  }
  return out
}

/* ───────────── authoring ───────────── */

export function slugify(title) {
  const ascii = String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 40)
  if (ascii.length >= 3) return STYLE_PREFIX + ascii
  const digest = createHash('sha1').update(String(title || Date.now())).digest('hex').slice(0, 8)
  return STYLE_PREFIX + digest
}

function dataUrlBuffer(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/u.exec(String(dataUrl || ''))
  if (!match) return null
  const buffer = Buffer.from(match[2], 'base64')
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) return null
  return { buffer, ext: match[1] === 'image/png' ? '.png' : match[1] === 'image/webp' ? '.webp' : '.jpg' }
}

function defaultGuide(input) {
  const lines = [
    `# ${input.title}`,
    '',
    input.summary || input.description,
    '',
    '## 怎么用',
    '',
    '- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。',
    '- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。',
  ]
  if (input.refs?.length) lines.push(`- 本风格带 ${input.refs.length} 张风格参考图，会随请求一起发送；MiniMax 不支持参考图，会自动改用 Seedream 或 Qwen。`)
  if (input.notes) lines.push('', '## 注意', '', input.notes)
  return lines.join('\n') + '\n'
}

/**
 * Create or update a style skill folder. Writes are atomic per file and the
 * folder is only ever one we own (name must start with `style-`).
 */
export async function saveStyle(input, { root = userSkillsDir(), overwrite = false } = {}) {
  const title = str(input.title, 40)
  if (!title) throw Object.assign(new Error('风格需要一个名字。'), { code: 'invalid-style' })
  const prompt = str(input.prompt, 2000)
  if (!prompt) throw Object.assign(new Error('风格需要一段风格描述（prompt）。'), { code: 'invalid-style' })
  let name = str(input.name, 64) || slugify(title)
  if (!name.startsWith(STYLE_PREFIX)) name = STYLE_PREFIX + name
  if (!SKILL_NAME.test(name)) throw Object.assign(new Error('风格技能名只能用小写字母、数字和连字符。'), { code: 'invalid-style' })

  const dir = join(root, name)
  if (!insideDir(root, name)) throw Object.assign(new Error('风格目录不合法。'), { code: 'invalid-style' })
  let existing = null
  try {
    const raw = await readFile(join(dir, 'SKILL.md'), 'utf8')
    existing = await parseFrontmatter(raw)
  } catch {
    existing = null
  }
  if (existing && !overwrite) {
    throw Object.assign(new Error(`已经有一个叫 ${name} 的技能；换个名字，或明确要求覆盖更新。`), { code: 'style-exists' })
  }
  if (existing && existing.data?.metadata?.kind !== STYLE_KIND) {
    throw Object.assign(new Error(`${name} 是一个普通技能，不是图片风格，不能覆盖。`), { code: 'style-exists' })
  }
  const previous = existing?.data?.metadata?.style || {}
  await mkdir(join(dir, 'refs'), { recursive: true })

  const refs = Array.isArray(previous.refs) && !input.replaceRefs ? previous.refs.filter(ref => typeof ref === 'string') : []
  const incoming = Array.isArray(input.refImages) ? input.refImages : []
  for (const dataUrl of incoming) {
    if (refs.length >= MAX_STYLE_REFS) break
    const decoded = dataUrlBuffer(dataUrl)
    if (!decoded) continue
    const digest = createHash('sha1').update(decoded.buffer).digest('hex').slice(0, 10)
    const rel = `refs/${digest}${decoded.ext}`
    if (refs.includes(rel)) continue
    await atomicWrite(join(dir, rel), decoded.buffer)
    refs.push(rel)
  }
  let cover = typeof previous.cover === 'string' ? previous.cover : ''
  const coverDecoded = dataUrlBuffer(input.coverImage)
  if (coverDecoded) {
    cover = `cover${coverDecoded.ext}`
    await atomicWrite(join(dir, cover), coverDecoded.buffer)
  }
  if (!cover && refs.length) cover = refs[0]

  const description = str(input.description, 600)
    || `图片风格「${title}」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。`
  const style = {
    title,
    category: str(input.category, 16) || (typeof previous.category === 'string' ? previous.category : '') || undefined,
    summary: str(input.summary, 160) || undefined,
    tags: list(input.tags, 12, 16),
    prompt,
    negative: str(input.negative, 600) || undefined,
    ratio: asRatio(input.ratio) || undefined,
    size: str(input.size, 24) || undefined,
    prefer: list(input.prefer, 3, 16).filter(id => PROVIDER_IDS.includes(id)),
    refs,
    cover: cover || undefined,
    version: existing ? (Number(previous.version) || 1) + 1 : 1,
    author: str(input.author, 40) || undefined,
  }
  for (const key of Object.keys(style)) if (style[key] === undefined || (Array.isArray(style[key]) && !style[key].length)) delete style[key]
  const front = {
    name,
    description,
    'disable-model-invocation': true,
    metadata: { kind: STYLE_KIND, style },
  }
  const guide = str(input.guide, 8000) || (existing ? existing.body.trim() : '') || defaultGuide({ ...input, title, refs })
  const text = `---\n${await stringifyYaml(front)}\n---\n\n${guide.trim()}\n`
  await atomicWrite(join(dir, 'SKILL.md'), text)
  return { name, dir, version: style.version, created: !existing }
}

/**
 * Move a style into a category without touching anything else (no version
 * bump: a category is library organisation, not part of the look).
 */
export async function setStyleCategory(style, category) {
  const file = join(style.dir, 'SKILL.md')
  const raw = await readFile(file, 'utf8')
  const parsed = await parseFrontmatter(raw)
  if (parsed?.data?.metadata?.kind !== STYLE_KIND) {
    throw Object.assign(new Error(`${style.name} 不是图片风格技能。`), { code: 'invalid-style' })
  }
  const value = str(category, 16)
  const meta = parsed.data.metadata.style || {}
  if (value) meta.category = value
  else delete meta.category
  parsed.data.metadata.style = meta
  await atomicWrite(file, `---\n${await stringifyYaml(parsed.data)}\n---\n\n${parsed.body.trim()}\n`)
  return { name: style.name, category: value }
}

/**
 * Set or clear the preview cover without touching the prompt, version or
 * anything else in the skill. Used by the starter-cover backfill so existing
 * installs get the generated previews without being treated as user edits.
 */
export async function setStyleCover(style, rel) {
  const file = join(style.dir, 'SKILL.md')
  const raw = await readFile(file, 'utf8')
  const parsed = await parseFrontmatter(raw)
  if (parsed?.data?.metadata?.kind !== STYLE_KIND) {
    throw Object.assign(new Error(`${style.name} 不是图片风格技能。`), { code: 'invalid-style' })
  }
  const value = str(rel, 200)
  if (value) {
    const full = insideDir(style.dir, value)
    if (!full) throw Object.assign(new Error('封面路径不合法。'), { code: 'invalid-style' })
  }
  const meta = parsed.data.metadata.style || {}
  if (value) meta.cover = value
  else delete meta.cover
  parsed.data.metadata.style = meta
  await atomicWrite(file, `---\n${await stringifyYaml(parsed.data)}\n---\n\n${parsed.body.trim()}\n`)
  return { name: style.name, cover: value }
}

export async function deleteStyle(name, { root = userSkillsDir() } = {}) {
  const value = str(name, 64)
  if (!value.startsWith(STYLE_PREFIX) || !SKILL_NAME.test(value)) {
    throw Object.assign(new Error('只能删除 style- 开头的风格技能。'), { code: 'invalid-style' })
  }
  const dir = insideDir(root, value)
  if (!dir) throw Object.assign(new Error('风格目录不合法。'), { code: 'invalid-style' })
  const parsed = await parseFrontmatter(await readFile(join(dir, 'SKILL.md'), 'utf8')).catch(() => null)
  if (parsed?.data?.metadata?.kind !== STYLE_KIND) {
    throw Object.assign(new Error(`${value} 不是图片风格技能，没有删除。`), { code: 'invalid-style' })
  }
  // Move to a trash folder beside the skills root instead of deleting outright.
  const trash = join(dirname(root), '.trash', 'image-styles')
  await mkdir(trash, { recursive: true })
  const target = join(trash, `${value}-${Date.now()}`)
  await rename(dir, target)
  return { name: value, trashedTo: target }
}

async function atomicWrite(file, content) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(temp, content)
  try {
    await rename(temp, file)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

export function publicStyle(style, coverUrl = '') {
  if (!style) return null
  return {
    name: style.name,
    title: style.title,
    category: style.category,
    summary: style.summary,
    tags: style.tags,
    prompt: style.prompt,
    negative: style.negative,
    ratio: style.ratio,
    prefer: style.prefer,
    refCount: style.refs.length,
    version: style.version,
    source: style.source,
    cover: coverUrl,
    path: style.dir.split(sep).join('/'),
  }
}
