/**
 * 技能随插件包走（11-23 定，照知流 Folio）：own-skills/ 里的 dshdesk-* 技能注册进 DSH 的技能目录，
 * 模型用 skill 工具加载，输入框也能 /技能名 调用。不再从 DSH Deck 往 ~/.agents/skills 装。
 *
 * 排序（数小的赢）：本插件 450，排在 ~/.agents/skills（500）前面。
 * 以前 DSH Deck 装进 ~/.agents/skills 的同名旧副本不会再更新，排在后面就不会盖住插件里的新版。
 * 用户自己的改法按约定写进 <技能名>-mine（另一个名字），不受影响；~/.dsh/skills（400）和项目里的技能仍然优先。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const OWN_SKILLS = fileURLToPath(new URL('../own-skills', import.meta.url))
export const SKILL_RANK = 450
const INVOCATION = { modelInvocable: true, userInvocable: true }

function parse(file) {
  const text = readFileSync(file, 'utf8')
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return null
  const field = (key) => (m[1].match(new RegExp(`^${key}:\\s*(.+)$`, 'm')) || [])[1]?.trim().replace(/^(["'])(.*)\1$/, '$2')
  const name = field('name'), description = field('description')
  return name && description ? { name, description, body: text.slice(m[0].length) } : null
}

/** own-skills 下每个带 SKILL.md 的目录。 */
export function readOwnSkills(dir = OWN_SKILLS) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, 'SKILL.md')))
    .map((entry) => {
      const skillDir = join(dir, entry.name)
      const file = join(skillDir, 'SKILL.md')
      return { dir: skillDir, file, ...parse(file) }
    })
    .filter((skill) => skill.name)
}

/** 加载时附在技能后面的一段：在工作台里怎么用。 */
export function addendum(skill) {
  return [
    '',
    '---',
    '',
    '## 在自媒体工作台里使用',
    '',
    `- 这个技能随自媒体工作台插件提供，目录是 \`${skill.dir}\`；上文的 \`scripts/\`、\`references/\` 都相对这个目录。`,
    '- 跳过安装、克隆、更新技能的步骤：这是插件自带的版本。',
    '- 产出用工作台工具（desk_*、radar_*）保存，成品可在成稿区预览；不要用 bash 改 desk.json、library.json，也不要只把文件拷到「下载」。',
    '- 用户想按自己的业务改做法时，用 skill_note 写进 <技能名>-mine，不要改这里。',
  ].join('\n') + '\n'
}

export function createSkillProvider(dir = OWN_SKILLS) {
  const candidate = (skill) => ({
    name: skill.name,
    description: skill.description,
    path: skill.file,
    invocation: INVOCATION,
    source: 'bundled',
    provider: 'dsh-creator-desk',
    rank: SKILL_RANK,
    locator: skill.dir,
    resourceBase: { kind: 'directory', path: skill.dir },
  })
  return {
    name: 'dsh-creator-desk',
    async list() {
      return readOwnSkills(dir).map(candidate)
    },
    async get(context) {
      if (typeof context.locator !== 'string' || dirname(context.locator) !== dir.replace(/\/$/, '') || basename(context.locator) !== context.name) return undefined
      const file = join(context.locator, 'SKILL.md')
      if (!existsSync(file)) return undefined
      const skill = { ...parse(file), file, dir: context.locator }
      if (skill.name !== context.name) return undefined
      const { rank, locator, ...summary } = candidate(skill)
      return { ...summary, content: skill.body + addendum(skill) }
    },
  }
}
