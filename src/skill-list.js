/**
 * 本工作台用到的技能清单：只读地看已安装技能目录里的 deck.json 与 SKILL.md，
 * 给输入框的 `/` 菜单一小段中文名和说明。不做安装，不发网络请求。
 *
 * 读取顺序（都能读不到，逐级退）：
 *   中文名：deck.json 的 title.zh → SKILL.md frontmatter 的 title / title.zh → 第一个 # 标题 → 技能名
 *   说明：  SKILL.md frontmatter 的 description → deck.json 的 description.zh → 空
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const HINT_LENGTH = 40

/** 只认文件开头的一段 `---` frontmatter；没有就返回空对象。 */
export function parseFrontmatter(markdown) {
  const text = String(markdown ?? '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) return {}
  const fields = {}
  for (const line of match[1].split(/\r?\n/)) {
    const entry = /^([A-Za-z][\w.-]*)\s*:\s*(.*)$/.exec(line)
    if (!entry) continue
    let value = entry[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    fields[entry[1]] = value
  }
  return fields
}

function plain(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function shorten(value) {
  const text = plain(value)
  const characters = Array.from(text)
  return characters.length > HINT_LENGTH ? characters.slice(0, HINT_LENGTH).join('') + '…' : text
}

function firstHeading(markdown) {
  const match = /^#[ \t]+(.+)$/m.exec(String(markdown ?? ''))
  return match ? plain(match[1]) : ''
}

function deckTitle(deck) {
  const title = deck?.title
  if (typeof title === 'string') return plain(title)
  return plain(title?.zh || title?.zh_CN || title?.en || '')
}

function deckDescription(deck) {
  const description = deck?.description
  if (typeof description === 'string') return plain(description)
  return plain(description?.zh || description?.zh_CN || description?.en || '')
}

/** 一个技能的菜单条目。读不到中文名就用技能名兜底，说明读不到就空着。 */
export function skillEntry(name, { markdown = '', deck = null } = {}) {
  const fields = parseFrontmatter(markdown)
  const title = deckTitle(deck)
    || plain(fields['title.zh'] || fields.title_zh || fields.title)
    || firstHeading(markdown)
    || name
  const hint = shorten(fields.description || deckDescription(deck))
  return { name, title, hint }
}

/** 按传入顺序读一组技能；不存在的目录/技能都只是缺元信息，不影响其他条目。 */
export async function readDeskSkills(names, skillsDir) {
  const wanted = [...new Set((Array.isArray(names) ? names : []).map(String).filter(Boolean))]
  if (!skillsDir) return wanted.map((name) => skillEntry(name))
  const items = []
  for (const name of wanted) {
    const dir = join(skillsDir, name)
    const [markdown, deckText] = await Promise.all([
      readFile(join(dir, 'SKILL.md'), 'utf8').catch(() => ''),
      readFile(join(dir, 'deck.json'), 'utf8').catch(() => ''),
    ])
    let deck = null
    if (deckText) {
      try { deck = JSON.parse(deckText) } catch {}
    }
    items.push(skillEntry(name, { markdown, deck }))
  }
  return items
}

/**
 * 已安装技能所在的目录：`$DSH_AGENTS_HOME/skills`，没设就是 `~/.agents/skills`。
 * 和 DSH 的 skill-filesystem 用同一套环境变量；本插件只读，不碰 ~/.dsh。
 */
export function skillsDirectory(env = process.env, home = '') {
  const configured = String(env?.DSH_AGENTS_HOME || '').trim()
  if (configured) {
    const expanded = configured.startsWith('~')
      ? join(String(home || ''), configured.replace(/^~[/\\]?/, ''))
      : configured
    return join(expanded, 'skills')
  }
  return join(String(home || ''), '.agents', 'skills')
}
