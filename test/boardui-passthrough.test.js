import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (rel) => readFile(new URL(rel, import.meta.url), 'utf8')

test('首屏 boardui.css 包含全部非激活子台透明透传规则，防止子台 CSS 懒加载前撑破对话滚动与输入框', async () => {
  const boardCss = await read('../src/boardui/boardui.css')
  const selectors = [
    '.b-chat-pass',
    '.vw-chat-pass',
    '.md-conversation-frame:not(.dsh-boardui)',
    '.vw-frame:not(.vw-boardui)',
    '.vw-frame:not(.vw-boardui) .vw-chat',
    '.vo-frame:not(.dsh-boardui)',
    '.vo-frame:not(.dsh-boardui) .vo-chat',
  ]
  const passBlock = boardCss.match(/\.b-chat-pass[\s\S]*?display:\s*contents;/)
  assert.ok(passBlock, 'boardui.css 必须声明 display: contents 透传规则块')
  for (const sel of selectors) {
    assert.ok(passBlock[0].includes(sel), `boardui.css 透传规则缺少 ${sel}`)
  }
  assert.match(boardCss, /\.vw-boardui \.vw-b-chat-body > \.vw-chat\s*\{/, '视频工作台激活态对话体也应在首屏具备 flex 约束')
})

test('视频/声音/主工作台非激活态外壳均内联 display: contents，不依赖懒加载样式表', async () => {
  const video = await read('../src/studios/video/src/client.jsx')
  const voice = await read('../src/studios/voice/src/client.jsx')
  const table = await read('../src/tabletop/DeskTable.jsx')

  assert.match(video, /<main className=\{active \? 'b-panel vw-b-chat' : 'vw-chat-pass'\} style=\{!active \? \{ display: 'contents' \} : undefined\}/)
  assert.match(video, /<div className=\{active \? 'vw-b-chat-body' : 'vw-chat-pass'\} style=\{!active \? \{ display: 'contents' \} : undefined\}>/)
  assert.match(video, /<div className="vw-chat" style=\{!active \? \{ display: 'contents' \} : undefined\}>/)

  assert.match(voice, /className: 'vo-frame', style: !active \? \{ display: 'contents' \} : undefined/)
  assert.match(voice, /<div className="vw-chat vo-chat" style=\{!active \? \{ display: 'contents' \} : undefined\}>/)

  assert.match(table, /style=\{!active \? \{ display: 'contents', \.\.\.frameProps\?\.style \} : frameProps\?\.style\}/)
  assert.match(table, /<main className=\{active \? 'b-panel vw-b-chat' : 'b-chat-pass'\} style=\{!active \? \{ display: 'contents' \} : undefined\}/)
  assert.match(table, /<div className=\{active \? 'vw-b-chat-body' : 'b-chat-pass'\} style=\{!active \? \{ display: 'contents' \} : undefined\}>/)
})

test('DeskTable 窄屏默认显示对话（非列表页）并在切页/切会话时按 defaultChatHidden 重置', async () => {
  const table = await read('../src/tabletop/DeskTable.jsx')
  assert.match(table, /useState\(\(\) => \(defaultChatHidden \? 'result' : 'chat'\)\)/)
  assert.match(table, /setNarrowPane\(defaultChatHidden \? 'result' : 'chat'\)/)
})

test('boardui-theme 宿主外壳接管从 [data-slot="main"] 向上定位 frameEl，且避免误伤 mainCol', async () => {
  const theme = await read('../src/boardui/boardui-theme.js')
  assert.match(theme, /const mainSlot = root\?\.querySelector\?\.\('\[data-slot="main"\]'\)/)
  assert.match(theme, /while \(frameEl && frameEl\.parentElement !== root\) frameEl = frameEl\.parentElement/)
  assert.match(theme, /if \(sidebarCol === mainCol\) sidebarCol = null/)
})
