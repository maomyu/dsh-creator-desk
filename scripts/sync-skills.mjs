/**
 * 把技能仓库（../dsh-deck-skills）里的 dshdesk-* 技能拷进本插件的 own-skills/。
 * 技能随插件包走（11-23 定，照知流 Folio）：改技能在 dsh-deck-skills 里改，发版前跑一次
 *   npm run sync-skills
 * 仓库里已经删掉的技能，这里也删掉；别的目录不碰。
 */
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SOURCE = process.env.DSH_DECK_SKILLS || join(ROOT, '..', 'dsh-deck-skills')
const TARGET = join(ROOT, 'own-skills')

const isSkill = async (dir) => (await stat(join(dir, 'SKILL.md')).catch(() => null))?.isFile()
const names = []
for (const entry of await readdir(SOURCE, { withFileTypes: true })) {
  if (entry.isDirectory() && entry.name.startsWith('dshdesk-') && await isSkill(join(SOURCE, entry.name))) names.push(entry.name)
}
if (!names.length) throw new Error(`没在 ${SOURCE} 找到 dshdesk-* 技能`)
await mkdir(TARGET, { recursive: true })
for (const entry of await readdir(TARGET, { withFileTypes: true })) {
  if (entry.isDirectory() && entry.name.startsWith('dshdesk-') && !names.includes(entry.name)) await rm(join(TARGET, entry.name), { recursive: true })
}
for (const name of names.sort()) {
  await rm(join(TARGET, name), { recursive: true, force: true })
  await cp(join(SOURCE, name), join(TARGET, name), { recursive: true })
}
console.log(`own-skills: ${names.length} 个技能（来自 ${SOURCE}）`)
