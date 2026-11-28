/**
 * 阶段 3 试点：随包携带的 `own-skills/` 画风技能（metadata.kind: video-art-style）。
 *
 * - 技能由插件根 ctx 交给宿主 skills 服务（全局层，rank 600），可装可卸；
 * - artStyles() 每次直接扫技能目录（同步接口，读目录最稳）：目录还在画风就在，
 *   删掉下一次读取就没有它；内置 19 套母画风始终可用，同 styleId 时技能优先；
 * - 示例图沿用画风库里已有的缩略图，技能只写 vendor/wanggan 下的相对路径。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installSkillProviders } from './skill-providers.js'

export const ART_STYLE_KIND = 'video-art-style'
export const ART_STYLE_RANK = 600
export const ART_STYLE_PROVIDER = 'dsh-video-workbench'
export const ART_STYLE_DIR = join(fileURLToPath(new URL('..', import.meta.url)), 'own-skills')
const PREVIEW_ROOT = fileURLToPath(new URL('../vendor/wanggan', import.meta.url))
const INVOCATION = { modelInvocable: true, userInvocable: true }

function unquote(value) {
  return String(value).trim().replace(/^(["'])(.*)\1$/u, '$2')
}

/** 只解析本试点用到的 frontmatter：name/description + metadata.{kind,styleId,label,when,prompt,preview}。 */
export function parseArtStyleSkill(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/u.exec(text)
  if (!match) return null
  const fields = {}
  const metadata = {}
  let inMetadata = false
  for (const line of match[1].split(/\r?\n/u)) {
    if (!line.trim()) continue
    if (!/^\s/u.test(line)) {
      inMetadata = /^metadata:\s*$/u.test(line)
      const top = /^([A-Za-z][\w-]*):\s*(.*)$/u.exec(line)
      if (top && !inMetadata) fields[top[1]] = unquote(top[2])
      continue
    }
    if (!inMetadata) continue
    const key = /^  ([A-Za-z][\w-]*):\s*(.*)$/u.exec(line)
    if (key) metadata[key[1]] = unquote(key[2])
  }
  if (fields.name && fields.description) return { name: fields.name, description: fields.description, metadata, body: text.slice(match[0].length).replace(/^\s+/u, '') }
  return null
}

/** 示例图路径：技能里写的是 vendor/wanggan 下的相对路径，越界或不存在时返回 ''。 */
export function previewFile(relative) {
  const raw = typeof relative === 'string' ? relative.trim() : ''
  if (!raw) return ''
  const file = resolve(PREVIEW_ROOT, raw)
  if (file !== PREVIEW_ROOT && !file.startsWith(PREVIEW_ROOT + sep)) return ''
  try { return statSync(file).isFile() ? file : '' } catch { return '' }
}

/** 当前目录里的画风技能；每次调用都重新读目录，删掉的技能不会留在画风库里。 */
export function readArtStyleSkills(directory = ART_STYLE_DIR) {
  if (!existsSync(directory)) return []
  const skills = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = join(directory, entry.name)
    const file = join(dir, 'SKILL.md')
    if (!existsSync(file)) continue
    let parsed
    try { parsed = parseArtStyleSkill(readFileSync(file, 'utf8')) } catch { continue }
    if (!parsed || parsed.metadata?.kind !== ART_STYLE_KIND) continue
    const styleId = String(parsed.metadata.styleId || '').trim()
    const label = String(parsed.metadata.label || '').trim()
    if (!styleId || !label) continue
    skills.push({
      ...parsed,
      dir,
      file,
      styleId,
      label,
      when: String(parsed.metadata.when || '').trim(),
      prompt: String(parsed.metadata.prompt || '').trim(),
      preview: String(parsed.metadata.preview || '').trim(),
    })
  }
  return skills.sort((a, b) => a.styleId.localeCompare(b.styleId))
}

/** ctx.skills 的候选格式：locator 是 SKILL.md 的绝对路径，资源根是技能目录。 */
export function artStyleCandidate(skill) {
  return {
    name: skill.name,
    description: skill.description,
    path: skill.file,
    invocation: INVOCATION,
    source: 'bundled',
    provider: ART_STYLE_PROVIDER,
    rank: ART_STYLE_RANK,
    locator: skill.file,
    resourceBase: { kind: 'directory', path: skill.dir },
    metadata: { ...skill.metadata, kind: ART_STYLE_KIND },
  }
}

export function createVideoArtStyleProvider({ directory = ART_STYLE_DIR } = {}) {
  return {
    name: ART_STYLE_PROVIDER,
    async list() {
      return { candidates: readArtStyleSkills(directory).map(artStyleCandidate), complete: true }
    },
    async get(candidate) {
      const skill = readArtStyleSkills(directory).find(item => item.file === candidate?.locator && item.name === candidate?.name)
      if (!skill) return undefined
      const { rank, locator, ...summary } = artStyleCandidate(skill)
      return { ...summary, content: skill.body }
    },
  }
}

/** 已安装画风技能 → 和内置母画风同形的条目（id/name/familyName/definition/previewFile/branches）。 */
export function artStyleEntries(directory = ART_STYLE_DIR) {
  return readArtStyleSkills(directory).map(skill => ({
    id: skill.styleId,
    name: skill.label,
    familyName: '视频画风技能',
    definition: [skill.when, skill.prompt].filter(Boolean).join('；').slice(0, 200),
    previewFile: previewFile(skill.preview),
    preview: skill.preview,
    branches: [],
    skillName: skill.name,
  }))
}

/** 技能在前，内置在后；同 styleId 时技能优先，卸载后内置的那套照常出现。 */
export function mergeArtStyles(builtin, installed) {
  const ids = new Set(installed.map(style => style.id))
  return [...installed, ...builtin.filter(style => !ids.has(style.id))]
}

/** 注册到未加 scope 的插件根 ctx 即全局层；没有 skills 服务时静默跳过，画风库仍用内置 19 套。 */
export function installVideoArtStyleSkills(app, options = {}) {
  const directory = options.directory ?? ART_STYLE_DIR
  return installSkillProviders(app, [() => createVideoArtStyleProvider({ directory })])
}
