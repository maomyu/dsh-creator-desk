/**
 * 选题箱原型（HeroUI 隔离岛）的本机预览：用你本机的真实选题和研究数据渲染，
 * 外面套一层工作台顶栏，右下角一个模拟的「左边输入框」，演示按钮把一句话放进输入框。
 * 产物 island/dist/preview.html（含本机数据，只在本机看，不进 git、不进插件包）。
 *
 *   node scripts/island-preview.mjs [--study <研究ID>] [--dark]
 */
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildIsland } from './island.mjs'
import { DeskStore } from '../src/desk.js'
import { DeskRadar } from '../src/radar/desk-radar.js'
import { inboxState } from '../src/radar/inbox-state.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : '' }
const home = join(homedir(), '.dsh')

const { code } = await buildIsland()
const desk = new DeskStore(join(home, 'creator-desk'))
const s = await desk.load()
const radar = new DeskRadar({ directory: join(home, 'viral-radar'), deskDir: join(ROOT, 'island', 'dist', '.probe'), desk })
const overview = { ideas: s.ideas, studies: s.drafts.filter((d) => d.kind === 'study') }
const states = {}
for (const st of await radar.store.studies()) states[st.id] = await inboxState({ overview, radar, studyId: st.id })
const first = await inboxState({ overview, radar, studyId: arg('--study') })
states[first.studyId || ''] = first

const html = `<!doctype html>
<html lang="zh-CN" data-theme="${process.argv.includes('--dark') ? 'dark' : 'light'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>选题箱原型</title>
<style>
  :root { --paper:#fbf9f5; --ink:#1c1917; --ink2:#57524c; --ink3:#847e75; --line:#e9e2d7; --brand:#b8432e; --soft:#f4efe7; }
  :root[data-theme=dark] { --paper:#16120e; --ink:#ede6db; --ink2:#b7aea2; --ink3:#8c8378; --line:#352d25; --brand:#d4674f; --soft:#211b16; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--paper); color: var(--ink); font: 14px/1.6 -apple-system, "PingFang SC", sans-serif; }
  .frame { display: flex; flex-direction: column; height: 100vh; }
  .bar { height: 52px; flex: none; display: flex; align-items: center; gap: 4px; padding: 0 16px; border-bottom: 1px solid var(--line); background: var(--paper); }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 600; padding-right: 12px; margin-right: 6px; border-right: 1px solid var(--line); white-space: nowrap; }
  .seal { width: 18px; height: 18px; border-radius: 5px; background: var(--brand); color: #fff; font: 600 11px/18px "Songti SC", serif; text-align: center; }
  .pages { display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; }
  .pages button { all: unset; cursor: pointer; padding: 6px 10px; border-radius: 8px; color: var(--ink2); font-size: 13.5px; white-space: nowrap; }
  .pages button[aria-current] { color: var(--ink); background: var(--soft); font-weight: 600; }
  .new { all: unset; cursor: pointer; margin-left: auto; padding: 6px 10px; border-radius: 9px; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink2); font-size: 13px; white-space: nowrap; }
  .canvas { flex: 1; min-height: 0; position: relative; }
  .composer { position: fixed; left: 16px; bottom: 16px; width: min(420px, calc(100vw - 32px)); border: 1px solid var(--line); border-radius: 14px; background: var(--paper); padding: 10px 12px; box-shadow: 0 10px 30px rgb(0 0 0 / .08); z-index: 5; }
  .composer small { display: block; font: 10.5px/1.4 "JetBrains Mono", ui-monospace, monospace; letter-spacing: .08em; color: var(--ink3); margin-bottom: 4px; }
  .composer p { margin: 0; min-height: 22px; color: var(--ink); }
  .composer p:empty::before { content: "（左边的输入框：右边按钮放进来的话会出现在这里）"; color: var(--ink3); }
  .tools { position: fixed; right: 16px; bottom: 16px; z-index: 5; display: flex; gap: 6px; }
  .tools button { all: unset; cursor: pointer; padding: 5px 9px; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--line); background: var(--paper); color: var(--ink2); font-size: 12px; }
  @media (max-width: 640px) { .brand span { display: none; } .new { display: none; } .tools { display: none; } }
</style>
</head>
<body>
<div class="frame">
  <div class="bar">
    <div class="brand"><span class="seal">媒</span><span>自媒体工作台</span></div>
    <nav class="pages" aria-label="工作台页面">
      <button>本周</button><button aria-current="page">选题箱</button><button>成稿</button><button>排期</button><button>复盘</button>
    </nav>
    <button class="new">＋ 新对话</button>
  </div>
  <div class="canvas" id="canvas"></div>
</div>
<div class="composer"><small>左边输入框 · 按回车才发</small><p id="said"></p></div>
<div class="tools"><button id="theme">浅色 / 深色</button></div>
<script>${code.replace(/<\/script/gi, '<\\/script')}</script>
<script>
  const states = ${JSON.stringify(states).replace(/</g, '\\u003c')};
  let current = states[${JSON.stringify(first.studyId || '')}];
  const said = document.getElementById('said');
  const actions = {
    say: (text) => { said.textContent = text },
    capture: async (text) => {
      current = { ...current, topics: [{ id: 'new-' + Date.now(), title: text, source: 'idea', at: '刚刚' }, ...current.topics] };
      island.update({ state: current }); return true
    },
    write: (topic) => { said.textContent = '（会打开这篇稿子：' + topic.title + '）' },
    study: (id) => { current = { ...states[id], tab: 'samples' }; island.update({ state: current }) },
    open: (url) => { said.textContent = '（会在右边浏览器 tab 打开原帖：' + url + '）' },
    keys: () => { said.textContent = '（会打开「接口与密钥」）' },
  };
  const island = window.__dshDeskIsland.mount(document.getElementById('canvas'), { view: 'inbox', state: current, actions });
  document.getElementById('theme').onclick = () => {
    const el = document.documentElement; el.dataset.theme = el.dataset.theme === 'dark' ? 'light' : 'dark';
  };
  const tab = new URLSearchParams(location.search).get('tab');
  if (tab) island.update({ state: { ...current, tab } });
</script>
</body>
</html>
`
await writeFile(join(ROOT, 'island', 'dist', 'preview.html'), html)
console.log(`preview: island/dist/preview.html（${(html.length / 1024).toFixed(0)} KB，研究 ${Object.keys(states).length} 个）`)
