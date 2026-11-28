/**
 * Install the bundled skills into the shared skill home (~/.agents/skills) so
 * every conversation sees them, without ever clobbering a user's edits.
 *
 * - Entry skills (image-workbench, image-style-creator) are owned by the plugin
 *   and updated when the bundled version is newer, unless the user changed them.
 * - Starter styles are copied once. After that they belong to the user: edits,
 *   renames and deletions stick (a deleted starter is not re-created).
 */
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFrontmatter, setStyleCategory, setStyleCover, userSkillsDir } from './styles-lib.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const BUNDLED = join(HERE, '..', 'skills')
const ENTRY_SKILLS = ['image-workbench', 'image-style-creator']

function digest(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

async function readText(file) {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return null
  }
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/**
 * @param {string} stateDir - where the install ledger lives (plugin data dir)
 * @returns {Promise<{ installed: string[], updated: string[], kept: string[] }>}
 */
export async function installBundledSkills(stateDir, { root = userSkillsDir(), logger } = {}) {
  const ledgerFile = join(stateDir, 'skills-ledger.json')
  let ledger = {}
  try {
    ledger = JSON.parse(await readFile(ledgerFile, 'utf8')) || {}
  } catch {
    ledger = {}
  }
  const report = { installed: [], updated: [], kept: [] }
  await mkdir(root, { recursive: true })

  for (const name of ENTRY_SKILLS) {
    const source = join(BUNDLED, name, 'SKILL.md')
    const bundled = await readText(source)
    if (bundled === null) continue
    const target = join(root, name, 'SKILL.md')
    const current = await readText(target)
    const bundledHash = digest(bundled)
    if (current === null) {
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, bundled)
      ledger[name] = { hash: bundledHash }
      report.installed.push(name)
      continue
    }
    const currentHash = digest(current)
    if (currentHash === bundledHash) {
      ledger[name] = { hash: bundledHash }
      continue
    }
    // Only replace a file we wrote ourselves and the user has not touched since.
    if (ledger[name]?.hash === currentHash) {
      await writeFile(target, bundled)
      ledger[name] = { hash: bundledHash }
      report.updated.push(name)
    } else {
      report.kept.push(name)
    }
  }

  const stylesDir = join(BUNDLED, 'styles')
  let starters = []
  try {
    starters = (await readdir(stylesDir, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch {
    starters = []
  }
  ledger.starters = ledger.starters && typeof ledger.starters === 'object' ? ledger.starters : {}
  for (const name of starters) {
    if (ledger.starters[name]) continue
    const target = join(root, name)
    if (!(await exists(target))) {
      await cp(join(stylesDir, name), target, { recursive: true, errorOnExist: false, force: false })
      report.installed.push(name)
    }
    ledger.starters[name] = { at: Date.now() }
  }

  // One-time backfill: starters installed before categories existed get the
  // bundled category, only if they still have none (never overrides the user).
  if (!ledger.categoriesBackfilled) {
    for (const name of starters) {
      try {
        const bundled = await parseFrontmatter(await readFile(join(stylesDir, name, 'SKILL.md'), 'utf8'))
        const category = bundled?.data?.metadata?.style?.category
        if (!category) continue
        const target = join(root, name, 'SKILL.md')
        const installed = await parseFrontmatter(await readFile(target, 'utf8')).catch(() => null)
        if (installed?.data?.metadata?.kind !== 'image-style' || installed.data.metadata.style?.category) continue
        await setStyleCategory({ name, dir: join(root, name) }, category)
        report.updated.push(`${name}#category`)
      } catch {
        // a missing or edited starter is the user's business
      }
    }
    ledger.categoriesBackfilled = true
  }

  // One-time backfill: starter styles installed before preview covers existed
  // get the bundled cover image. Never overwrite an existing cover or file.
  if (!ledger.coversBackfilled) {
    for (const name of starters) {
      try {
        const bundledDir = join(stylesDir, name)
        const files = await readdir(bundledDir)
        const coverFile = files.find(file => /^cover\.(?:jpe?g|png|webp)$/iu.test(file))
        if (!coverFile) continue
        const targetDir = join(root, name)
        const targetSkill = await parseFrontmatter(await readFile(join(targetDir, 'SKILL.md'), 'utf8')).catch(() => null)
        if (targetSkill?.data?.metadata?.kind !== 'image-style') continue
        if (targetSkill.data.metadata.style?.cover) continue
        const targetCover = join(targetDir, coverFile)
        if (await exists(targetCover)) continue
        await cp(join(bundledDir, coverFile), targetCover)
        await setStyleCover({ name, dir: targetDir }, coverFile)
        report.updated.push(`${name}#cover`)
      } catch {
        // a missing or edited starter is the user's business
      }
    }
    ledger.coversBackfilled = true
  }

  await mkdir(stateDir, { recursive: true })
  await writeFile(ledgerFile, JSON.stringify(ledger, null, 2))
  if (report.installed.length || report.updated.length) {
    logger?.info?.('image-workbench: skills installed %s, updated %s', report.installed.join(',') || '-', report.updated.join(',') || '-')
  }
  return report
}
