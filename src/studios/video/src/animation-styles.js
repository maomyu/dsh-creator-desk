import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BUNDLED_STYLES_DIR = fileURLToPath(new URL('../../../../own-skills/dshdesk-video-animation/styles', import.meta.url))

export function customStylesDir() {
  const home = process.env.DSH_HOME || path.join(homedir(), '.dsh')
  return path.join(home, 'video-workbench', 'custom-styles')
}

const DEFAULT_CATEGORIES = {
  黑底科技: '科技感',
  扁平流程图: '信息图',
  手绘笔记: '手绘',
  复古报刊: '报刊',
  复古剪纸: '拼贴',
  超现实拼贴: '拼贴',
  立体卡通: '立体插画',
}

const IMAGE_RE = /\.(?:png|jpe?g|webp)$/iu
const naturalCompare = (a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
const STYLE_CACHE_MAX = 16
const styleDirCache = new Map()

function directorySignature(rootDir) {
  let rootStat, entries
  try {
    rootStat = statSync(rootDir)
    entries = readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return null
  }
  const parts = [`${rootStat.mtimeMs}`]
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const styleDir = path.join(rootDir, entry.name)
    let cardMtime = 0, stillsMtime = 0, dirMtime = 0
    try { dirMtime = statSync(styleDir).mtimeMs } catch {}
    try { cardMtime = statSync(path.join(styleDir, '风格卡.md')).mtimeMs } catch {}
    try { stillsMtime = statSync(path.join(styleDir, '静帧')).mtimeMs } catch {}
    parts.push(`${entry.name}:${dirMtime}:${cardMtime}:${stillsMtime}`)
  }
  return parts.join('|')
}

function parseFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/u.exec(raw)
  if (!match) return { meta: {}, body: raw }
  const meta = {}
  for (const line of match[1].split(/\r?\n/u)) {
    const kv = /^([a-zA-Z0-9_\u4e00-\u9fff-]+)\s*:\s*(.+?)\s*$/u.exec(line)
    if (!kv) continue
    meta[kv[1].trim()] = kv[2].replace(/^["']|["']$/gu, '').trim()
  }
  return { meta, body: raw.slice(match[0].length) }
}

/** Parse 风格卡.md into { id?, name, category, summary, suitableFor, size }. */
export function parseStyleCard(markdown, dirName) {
  const { meta, body } = parseFrontmatter(String(markdown || ''))
  const lines = body.split(/\r?\n/u)
  const heading = lines.find(line => /^#\s+/u.test(line))
  const rawTitle = heading ? heading.replace(/^#\s+/u, '').trim() : dirName
  const cleanName = meta.name || meta.名称 || rawTitle.replace(/[（(][^）)]+[）)]\s*$/u, '').trim() || dirName

  // Collect first non-empty prose paragraph after the H1 heading (before any ## heading).
  const prose = []
  let seenHeading = !heading
  for (const line of lines) {
    if (!seenHeading) {
      if (line === heading) seenHeading = true
      continue
    }
    if (/^##/u.test(line)) break
    const trimmed = line.trim()
    if (!trimmed) {
      if (prose.length) break
      continue
    }
    if (/^[-*>|]/u.test(trimmed)) break
    prose.push(trimmed)
  }
  const intro = prose.join(' ')
  const suitableMatch = /适合(?:讲|用于|做|表达)?([^；。]+)/u.exec(intro)
  const suitableFor = meta.suitableFor || meta.适合 || (suitableMatch ? suitableMatch[0].trim() : '')
  const rawSummary = meta.summary || meta.简介 || (suitableMatch ? intro.slice(0, suitableMatch.index).trim() : intro)
  const summary = rawSummary.replace(/[；;，,。.]\s*$/u, '').trim() || intro.slice(0, 120)
  const category = meta.category || meta.分类 || DEFAULT_CATEGORIES[dirName] || DEFAULT_CATEGORIES[cleanName] || ''
  const size = meta.size || meta.画幅 || '1080×1920'
  return {
    id: meta.id || dirName,
    name: cleanName,
    category,
    summary,
    suitableFor,
    size,
  }
}

function readPreviews(styleDir) {
  const stillsDir = path.join(styleDir, '静帧')
  try {
    if (statSync(stillsDir).isDirectory()) {
      const files = readdirSync(stillsDir)
        .filter(name => !name.startsWith('.') && IMAGE_RE.test(name))
        .sort(naturalCompare)
        .map(name => path.join(stillsDir, name))
        .filter(file => { try { return statSync(file).isFile() } catch { return false } })
      if (files.length) return files
    }
  } catch { /* no 静帧 directory */ }

  // Fallback for custom styles placing a preview image directly in the style folder.
  try {
    const fallback = readdirSync(styleDir)
      .filter(name => /^(?:preview|cover|still|样图)/iu.test(name) && IMAGE_RE.test(name))
      .sort(naturalCompare)
      .map(name => path.join(styleDir, name))
      .filter(file => { try { return statSync(file).isFile() } catch { return false } })
    return fallback
  } catch {
    return []
  }
}

function scanDirectory(rootDir, source) {
  const sig = directorySignature(rootDir)
  const cacheKey = `${source}:${rootDir}`
  if (!sig) { styleDirCache.delete(cacheKey); return [] }
  const hit = styleDirCache.get(cacheKey)
  if (hit && hit.sig === sig) return hit.styles
  let entries
  try {
    entries = readdirSync(rootDir, { withFileTypes: true })
  } catch {
    styleDirCache.delete(cacheKey)
    return []
  }
  const results = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const styleDir = path.join(rootDir, entry.name)
    const cardFile = path.join(styleDir, '风格卡.md')
    let cardText
    try {
      if (!statSync(cardFile).isFile()) continue
      cardText = readFileSync(cardFile, 'utf8')
    } catch {
      continue
    }
    const parsed = parseStyleCard(cardText, entry.name)
    const previews = readPreviews(styleDir)
    results.push({
      id: parsed.id,
      name: parsed.name,
      category: parsed.category || (source === 'custom' ? '自定义' : '讲解动画'),
      summary: parsed.summary,
      suitableFor: parsed.suitableFor,
      preview: previews[0] || '',
      previews,
      size: parsed.size || '1080×1920',
      source,
    })
  }
  const sorted = results.sort((a, b) => naturalCompare(a.name, b.name))
  if (styleDirCache.has(cacheKey)) styleDirCache.delete(cacheKey)
  styleDirCache.set(cacheKey, { sig, styles: sorted })
  while (styleDirCache.size > STYLE_CACHE_MAX) {
    styleDirCache.delete(styleDirCache.keys().next().value)
  }
  return sorted
}

/**
 * Synchronously scan bundled Dashi vertical animation styles and user custom styles.
 * Custom styles with the same id override bundled entries.
 */
export function animationStyles(options = {}) {
  const bundledDir = options.bundledDir ?? BUNDLED_STYLES_DIR
  const customDir = options.customDir ?? customStylesDir()
  const bundled = scanDirectory(bundledDir, 'bundled')
  const custom = scanDirectory(customDir, 'custom')
  const byId = new Map()
  for (const style of bundled) byId.set(style.id, style)
  for (const style of custom) byId.set(style.id, style)
  return { styles: [...byId.values()] }
}
