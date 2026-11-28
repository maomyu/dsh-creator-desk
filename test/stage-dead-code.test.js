/**
 * 死代码清完之后的护栏：
 * - styles.css 里不再有零引用的类，规则也没把排版弄乱；
 * - 旧链路的组件不再被挂载；
 * - 文件页/排期页真正用到的开关还在。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFile(join(root, path), 'utf8')

async function sources() {
  const out = []
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (['node_modules', 'dist', '.git', '.bench'].includes(entry.name)) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (/\.(js|jsx|ts|tsx|css|mjs)$/.test(entry.name)) out.push({ path, text: await readFile(path, 'utf8') })
    }
  }
  for (const dir of ['src', 'test', 'scripts']) await walk(join(root, dir))
  return out
}

test('styles.css：零引用的类删掉了，规则也还能解析', async () => {
  const css = await read('src/styles.css')
  const hits = (text, name) => new RegExp(`(^|\\n)\\s*${name.replace(/\./g, '\\.')}[\\s,{.:]`).test(text)
  // 护栏自己先得能认出一条死规则，不然下面全是空过。
  assert.ok(hits('\n.md-wrap { color: red }', '.md-wrap'), '护栏要能认出死规则')
  assert.ok(!hits('\n.md-wrapup { color: red }', '.md-wrap'), '不能把前缀相同的活类当死规则')
  for (const gone of ['.sc-video-studio', '.mf-nophone', '.md-wrap', '.sc-words']) {
    // 允许作为别的选择器里的字面量出现？不：这几个整条规则都该没了。
    assert.ok(!hits(css, gone), `${gone} 的规则还在`)
  }
  assert.equal((css.match(/{/g) || []).length, (css.match(/}/g) || []).length, '括号配平')
})

test('styles.css：不再有整条选择器都零引用的规则', async () => {
  const css = await read('src/styles.css')
  const all = await sources()
  const texts = all.filter((file) => file.path !== join(root, 'src/styles.css')).map((file) => file.text)
  const used = (name) => texts.some((text) => text.includes(name))
  // 只在括号外拆逗号：:is(a, b) 里的逗号不是两个选择器。
  const split = (list) => {
    const parts = []
    let depth = 0
    let start = 0
    for (let i = 0; i < list.length; i++) {
      const ch = list[i]
      if (ch === '(' || ch === '[') depth += 1
      else if (ch === ')' || ch === ']') depth -= 1
      else if (ch === ',' && depth === 0) { parts.push(list.slice(start, i)); start = i + 1 }
    }
    parts.push(list.slice(start))
    return parts.map((part) => part.trim()).filter(Boolean)
  }

  const dead = []
  for (const match of css.matchAll(/([^{}]+)\{/g)) {
    const prelude = match[1].trim()
    if (!prelude || prelude.startsWith('@') || prelude.includes('@keyframes')) continue
    for (const selector of split(prelude)) {
      const classes = [...selector.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1])
      if (classes.length && classes.every((name) => !used(name))) dead.push(selector)
    }
  }
  assert.deepEqual(dead, [], `这些选择器已经没有代码用了：${dead.join(' | ')}`)
})

test('旧链路不再挂载：Production / StudyList / WeekPage / Showcase 的入口都断了', async () => {
  const client = await read('src/client.jsx')
  assert.doesNotMatch(client, /import \{ Production \}/)
  assert.doesNotMatch(client, /import \{ StudyList \}/)
  assert.doesNotMatch(client, /import \{ WeekPage/)
  assert.doesNotMatch(client, /ScheduleButton \} from '\.\/forms\.jsx'/)
  // DeskPages 的死参数
  assert.match(client, /export function DeskPages\(\{ api, dock, open, suggest, pollMs = 3000 \}\)/)

  const tabs = await read('src/tabs.jsx')
  assert.doesNotMatch(tabs, /from '\.\/showcase\.jsx'/)
  assert.doesNotMatch(tabs, /function DraftPage/)

  const production = await read('src/production.jsx')
  assert.doesNotMatch(production, /export function Production/)

  const study = await read('src/study.jsx')
  assert.doesNotMatch(study, /export function StudyList/)

  const week = await read('src/week.jsx')
  assert.doesNotMatch(week, /export function WeekPage/)
  assert.match(week, /export function WeekContent/, '真在用的本周页还在')
})

/* ── ScheduleButton 挂到排期页 ─────────────────────────────────── */

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: {
    resolveDir: join(root, 'src/'),
    contents: `export { default as Schedule } from './stage/magazine/Schedule'`,
  },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react', 'react-dom'], loader: { '.css': 'text' },
  jsx: 'automatic', jsxImportSource: 'react',
  alias: { 'react/jsx-runtime': join(root, 'src/stage/jsx-runtime.js') },
})
const module = { exports: {} }
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module, module.exports, (id) => (id === 'react-dom' ? { createPortal: (node) => node } : require(id)))
const { Schedule } = module.exports
const h = React.createElement
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })

test('排期页：待排的卡上真的有一个挑时间的入口', async () => {
  const slots = []
  const state = {
    weekStart: '2026-11-16', today: '2026-11-18',
    slots: [], backlog: [{ id: 'd1:douyin', title: '还没排的一篇', time: '20:00' }],
  }
  let row
  await act(async () => {
    row = create(h(Schedule, {
      state,
      actions: {
        arrange: (slot) => {
          slots.push(slot.id)
          return h('button', { type: 'button', 'data-testid': 'arrange-slot', onClick: () => slots.push('clicked') }, '定个时间')
        },
      },
    }))
  })
  const buttons = row.root.findAll((n) => n.props && n.props['data-testid'] === 'arrange-slot')
  assert.equal(buttons.length, 1, '每张待排卡都有一个入口')
  await act(async () => { buttons[0].props.onClick() })
  assert.deepEqual(slots, ['d1:douyin', 'clicked'])
  await act(async () => row.unmount())
})

