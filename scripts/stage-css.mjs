/**
 * 舞台画布的样式包：令牌、原子类、画布样式，加一层只作用于 .stage-scope 的重置，
 * 最后是 Tailwind 按 src/stage 里用到的类生成的那一小段。
 * 生成结果写进 src/stage/styles/generated.css，构建和测试都直接读它（文件进仓库）。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import stageConfig from '../tailwind.stage.js'

const read = (name) => readFile(new URL(`../src/stage/styles/${name}`, import.meta.url), 'utf8')

// 原型靠 Tailwind 的 preflight 打底；宿主里不能全局重置，所以只重置舞台这一块。
// 放在最前、且用 :where() 压低权重：组件自己的样式永远压得住这一层。
const RESET = `
.stage-scope, .stage-scope *, .stage-scope *::before, .stage-scope *::after { box-sizing: border-box; }
.stage-scope { margin: 0; color: var(--stage-c-ink); font: 13px/1.6 var(--stage-sans); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
.stage-scope :where(h1, h2, h3, h4, p, ul, ol, figure) { margin: 0; }
.stage-scope :where(ul, ol) { padding: 0; list-style: none; }
.stage-scope :where(button, input, textarea, select) { font: inherit; color: inherit; }
.stage-scope :where(button) { cursor: pointer; border: 0; background: none; padding: 0; text-align: inherit; }
.stage-scope ::selection { background: color-mix(in oklab, var(--stage-c-accent) 26%, transparent); }
.stage-scope :focus-visible { outline: 2px solid var(--stage-c-accent); outline-offset: 2px; border-radius: 7px; }
.stage-scope .scroll-thin { scrollbar-width: thin; scrollbar-color: var(--stage-c-line-2) transparent; }
.stage-scope .scroll-thin::-webkit-scrollbar { width: 8px; height: 8px; }
.stage-scope .scroll-thin::-webkit-scrollbar-thumb { background: var(--stage-c-line-2); border-radius: 99px; border: 2px solid transparent; background-clip: content-box; }
.stage-scope .scroll-thin::-webkit-scrollbar-track { background: transparent; }
`

/** 宿主跟系统走暗色时也要有暗色：把暗色那一段照原样放进一条媒体查询。 */
function withSystemDark(css) {
  const block = css.match(/:root\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/)
  if (!block) return css
  const media = `\n@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) {${block[1]}\n  }\n}\n`
  return css.replace(block[0], block[0] + media)
}

export async function buildStageCss() {
  const base = [await read('tokens.css'), await read('atoms.css'), await read('bench.css'), await read('layout.css')].join('\n')
  const input = RESET + base + '\n@tailwind components;\n@tailwind utilities;\n'
  const result = await postcss([tailwindcss(stageConfig)]).process(input, { from: undefined })
  return withSystemDark(result.css)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const css = await buildStageCss()
  const target = new URL('../src/stage/styles/generated.css', import.meta.url)
  await writeFile(target, css)
  console.log('舞台样式已生成', (css.length / 1024).toFixed(1) + ' KB')
}
