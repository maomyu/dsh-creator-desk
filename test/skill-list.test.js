/**
 * 技能清单：宿主只读地读已安装技能的 deck.json / SKILL.md，客户端取一次后缓存。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseFrontmatter, readDeskSkills, skillEntry, skillsDirectory } from '../src/skill-list.js'
import { createSkillItemsLoader, normalizeSkillItems } from '../src/shell/skill-items.js'

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'desk-skills-'))
  await mkdir(join(dir, 'with-deck'))
  await writeFile(join(dir, 'with-deck', 'deck.json'), JSON.stringify({
    title: { zh: '定画风', en: 'Choose a Look' },
    description: { zh: '定图文和封面的画风：跟用户的对标图、从风格库挑，或由助手给方向。' },
  }))
  await writeFile(join(dir, 'with-deck', 'SKILL.md'), '---\nname: with-deck\ndescription: 技能自己的说明，比 deck 长一些，说明定画风怎么做。\n---\n\n# 定画风\n')
  await mkdir(join(dir, 'heading-only'))
  await writeFile(join(dir, 'heading-only', 'SKILL.md'), `---\nname: heading-only\ndescription: ${'长'.repeat(60)}\n---\n\n# 开稿和找稿\n`)
  await mkdir(join(dir, 'plain'))
  await writeFile(join(dir, 'plain', 'SKILL.md'), '没有 frontmatter 的说明\n')
  return dir
}

test('frontmatter 的普通字段、带点的字段和引号都认', () => {
  const fields = parseFrontmatter('---\nname: a\ntitle.zh: "定画风"\ndescription: 做一件事\n---\n\n# 正文\n')
  assert.equal(fields.name, 'a')
  assert.equal(fields['title.zh'], '定画风')
  assert.equal(fields.description, '做一件事')
  assert.deepEqual(parseFrontmatter('# 没有 frontmatter'), {})
})

test('技能清单：deck.json 中文名优先，其次 SKILL.md 标题，读不到用技能名', async () => {
  const dir = await fixture()
  try {
    const items = await readDeskSkills(['with-deck', 'heading-only', 'plain', 'missing'], dir)
    assert.deepEqual(items, [
      { name: 'with-deck', title: '定画风', hint: '技能自己的说明，比 deck 长一些，说明定画风怎么做。' },
      { name: 'heading-only', title: '开稿和找稿', hint: `${'长'.repeat(40)}…` },
      { name: 'plain', title: 'plain', hint: '' },
      { name: 'missing', title: 'missing', hint: '' },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('技能清单按传入顺序、去重，坏目录不影响其他条目', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-skills-missing-'))
  try {
    const items = await readDeskSkills(['b', 'a', 'b'], dir)
    assert.deepEqual(items.map((item) => item.name), ['b', 'a'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('只有 deck.json 没 SKILL.md 也能读出中文名和说明', () => {
  const entry = skillEntry('only-deck', {
    deck: { title: { zh: '出图' }, description: { zh: '按定稿的文案出封面和配图。' } },
    markdown: '',
  })
  assert.deepEqual(entry, { name: 'only-deck', title: '出图', hint: '按定稿的文案出封面和配图。' })
})

test('客户端：清单取一次就缓存，坏条目丢掉，失败返回空表并可重试', async () => {
  assert.deepEqual(normalizeSkillItems([{ name: 'a' }, { name: '' }, null, { title: 'x' }]), [{ name: 'a', title: 'a', hint: '', source: 'plugin' }])
  let calls = 0
  const loader = createSkillItemsLoader(async () => {
    calls += 1
    return { skills: [{ name: 'a', title: '开稿', hint: '开稿' }, { name: '', title: '坏' }] }
  })
  assert.deepEqual(await loader.load(), [{ name: 'a', title: '开稿', hint: '开稿', source: 'plugin' }])
  assert.deepEqual(await loader.load(), [{ name: 'a', title: '开稿', hint: '开稿', source: 'plugin' }])
  assert.equal(calls, 1)

  let failures = 0
  const flaky = createSkillItemsLoader(async () => {
    failures += 1
    if (failures === 1) throw new Error('还没准备好')
    return { skills: [{ name: 'b' }] }
  })
  assert.deepEqual(await flaky.load(), [], '取不到就是空列表，菜单不出现')
  assert.deepEqual(await flaky.load(), [{ name: 'b', title: 'b', hint: '', source: 'plugin' }], '下一次还能再试')
})

test('技能目录：DSH_AGENTS_HOME 优先，没设就是 ~/.agents/skills', () => {
  assert.equal(skillsDirectory({}, '/home/me'), '/home/me/.agents/skills')
  assert.equal(skillsDirectory({ DSH_AGENTS_HOME: '/srv/agents' }, '/home/me'), '/srv/agents/skills')
  assert.equal(skillsDirectory({ DSH_AGENTS_HOME: '~/agents' }, '/home/me'), '/home/me/agents/skills')
  assert.equal(skillsDirectory({ DSH_AGENTS_HOME: '  ' }, '/home/me'), '/home/me/.agents/skills')
})
