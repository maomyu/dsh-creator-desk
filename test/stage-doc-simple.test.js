import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      export { default as Doc } from './stage/magazine/Doc'
      export { Boundary } from './shell/boundary'
    `,
  },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react'],
  jsx: 'automatic', jsxImportSource: 'react',
  alias: { 'react/jsx-runtime': fileURLToPath(new URL('../src/stage/jsx-runtime.js', import.meta.url)) },
})
const module = { exports: {} }
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module, module.exports, require)
const { Doc, Boundary } = module.exports
const h = React.createElement
const byTestId = (row, name) => row.root.findAllByProps({ 'data-testid': name })
const json = (row) => JSON.stringify(row.toJSON())

test('成稿只在成片就绪时回显视频，使用浏览器播放控件', async () => {
  const state = {
    form: 'video',
    media: { original: '/reference.mp4' },
    images: ['/reference.jpg'],
    title: '项目标题',
    shots: [{ line: '分镜字幕' }],
  }
  const row = create(h(Doc, { state }))
  assert.equal(byTestId(row, 'doc-empty').length, 1)
  assert.equal(row.root.findAllByType('video').length, 0)

  await act(async () => row.update(h(Doc, { state: { ...state, media: { ...state.media, final: '/final.mp4' } } })))
  const player = row.root.findByType('video')
  assert.equal(player.props.src, '/final.mp4')
  assert.equal(player.props.controls, true)
  assert.equal(player.props.playsInline, true)
  assert.ok(!player.props.autoPlay)
  assert.equal(row.root.findAllByType('button').length, 0)
  assert.doesNotMatch(json(row), /reference|项目标题|分镜字幕|发布前/)
  row.unmount()
})

test('旧成片只在展开后加载，播放器受协作卡宽高限制，关闭后仍默认播新版', async () => {
  const state = { form: 'video', media: { final: '/v3.mp4' }, collaboration: [{
    key: 'video:0', agent: '视频 Agent', label: '成片', tasks: [],
    history: [{ name: '03', kind: 'video', src: '/03.mp4' }],
  }] }
  const row = create(h(Doc, { state }))
  const card = row.root.findByProps({ className: 'folio-collaboration' })
  const details = card.findByType('details')
  assert.equal(card.findAllByType('video').length, 0)
  await act(async () => details.props.onToggle({ currentTarget: { open: true } }))
  const old = details.findByType('figure').findByType('video')
  assert.equal(old.props.src, '/03.mp4')
  assert.equal(old.props.controls, true)
  assert.equal(old.props.preload, 'none')
  const css = readFileSync(new URL('../dist/desk.css', import.meta.url), 'utf8')
  const bounds = css.match(/\.folio-collaboration details video:not\(:fullscreen\)\{([^}]+)\}/)?.[1] || ''
  assert.match(bounds, /(?:^|;)width:100%(?:;|$)/)
  assert.match(bounds, /(?:^|;)max-height:/)
  await act(async () => details.props.onToggle({ currentTarget: { open: false } }))
  assert.equal(row.root.findByType('video').props.src, '/v3.mp4')
  row.unmount()
})

test('已采用的配音可以单独试听，换音频时清掉旧的播放错误', async () => {
  const state = { form: 'video', narration: { src: '/old.wav', stale: true } }
  const row = create(h(Doc, { state }))
  const audio = row.root.findByType('audio')
  assert.equal(audio.props.controls, true)
  assert.equal(audio.props.preload, 'metadata')
  assert.ok(!audio.props.autoPlay)
  assert.equal(byTestId(row, 'doc-empty').length, 0)
  assert.match(json(row), /上一版配音/)

  await act(async () => audio.props.onError())
  assert.match(json(row), /配音文件暂时无法播放/)
  await act(async () => row.update(h(Doc, { state: { ...state, narration: { src: '/new.wav' } } })))
  assert.equal(row.root.findByType('audio').props.src, '/new.wav')
  assert.doesNotMatch(json(row), /上一版配音|暂时无法播放/)
  row.unmount()
})

test('图文成稿只翻生成图，翻页按钮有边界', async () => {
  const state = {
    form: 'note',
    slides: [{ src: '/first.webp', label: '第 1 张' }, { src: '/second.webp', label: '第 2 张' }],
    images: ['/reference.jpg'],
  }
  const row = create(h(Doc, { state }))
  const page = () => row.root.findByProps({ 'data-testid': 'preview-final-image' })
  const button = (label) => row.root.findByProps({ 'aria-label': label })

  assert.deepEqual(row.root.findByType('figure').children.map(child => child.type), ['figcaption', 'img'])
  assert.equal(page().props.className, 'stage-preview-media')
  assert.equal(page().props.src, '/first.webp')
  assert.equal(button('上一张').props.disabled, true)
  await act(async () => button('下一张').props.onClick())
  assert.equal(page().props.src, '/second.webp')
  assert.equal(button('下一张').props.disabled, true)
  await act(async () => button('上一张').props.onClick())
  assert.equal(page().props.src, '/first.webp')
  assert.doesNotMatch(json(row), /reference\.jpg|发布前/)
  assert.equal(row.root.findAllByType('input').length, 0)
  assert.equal(row.root.findAllByType('textarea').length, 0)
  row.unmount()
})

test('只有原图且没有已保存的文案时，图文成稿保持空态', () => {
  const row = create(h(Doc, { state: { form: 'note', images: ['/reference.webp'] } }))
  assert.equal(byTestId(row, 'doc-empty').length, 1)
  assert.doesNotMatch(json(row), /reference\.webp/)
  row.unmount()
})

test('长文预览使用成稿 Markdown、封面与已登记的正文配图', () => {
  const state = {
    form: 'article',
    title: '旧标题栏',
    markdown: '## 一段标题\n\n**正文**\n\n![对照图](media:diagram)\n\n<script>alert(1)</script>',
    articleCover: '/cover.webp',
    articleMedia: [{ id: 'diagram', mimeType: 'image/webp', file: '/inline.webp' }],
  }
  const row = create(h(Doc, { state }))
  assert.equal(row.root.findByType('img').props.src, '/cover.webp')
  const html = row.root.find((node) => node.type === 'div' && node.props.dangerouslySetInnerHTML).props.dangerouslySetInnerHTML.__html
  assert.match(html, /<h2.*>一段标题<\/h2>/)
  assert.match(html, /<strong.*>正文<\/strong>/)
  assert.match(html, /src="\/inline\.webp" alt="对照图"/)
  assert.match(html, /&lt;script&gt;/)
  assert.doesNotMatch(json(row), /旧标题栏|发布前/)
  row.unmount()
})

test('长文素材无法解析时保留可读的正文', () => {
  const markdown = '这篇仍可读\n\n![缺失图片](media:missing)'
  const row = create(h(Doc, { state: { form: 'article', markdown } }))
  assert.equal(row.root.findByType('p').props.children, markdown)
  assert.equal(row.root.findAllByType('img').length, 0)
  row.unmount()
})

test('画布部件出错时显示原因与重试', () => {
  const FailingPreview = () => { throw new Error('这张图读取失败') }
  const row = create(h(Boundary, null, h(FailingPreview)))
  assert.equal(byTestId(row, 'desk-crashed').length, 1)
  assert.match(json(row), /这张图读取失败/)
  assert.match(json(row), /重试/)
  row.unmount()
})

test('成片优先于本稿协作展示，主画布已显示的图不在协作卡重复渲染，且协作图片受容器宽高约束', () => {
  const state = {
    form: 'video',
    slides: [{ src: '/shot1.jpg', label: '第 1 镜' }],
    collaboration: [
      { key: 'analysis:0', label: '逐镜方案', agent: '视频工作台', tasks: [{ id: 'a1', name: '视频工作台', state: '已写回 5 镜方案' }] },
      { key: 'asset:0', label: '第 1 镜', agent: '生图 Agent', tasks: [], current: { src: '/shot1.jpg', name: '课堂满座', kind: 'image' } },
      { key: 'asset:1', label: '第 2 镜', agent: '生图 Agent', tasks: [], current: { src: '/shot2.jpg', name: '学习金字塔', kind: 'image' } },
    ],
  }
  const row = create(h(Doc, { state }))
  const rootChildren = row.toJSON().children.map(node => node.props?.className)
  assert.ok(rootChildren.indexOf('folio-output') < rootChildren.indexOf('folio-collaboration'), '主成品必须排在本稿协作前面')
  const collab = row.root.findByProps({ className: 'folio-collaboration' })
  // shot1.jpg is already in slides -> must not render a duplicate <img> inside collaboration; shot2.jpg is unique -> renders once
  const collabImgs = collab.findAllByType('img').map(img => img.props.src)
  assert.deepEqual(collabImgs, ['/shot2.jpg'])
  // Status omits repeated agent name ("视频工作台") and omits empty status nodes on asset rows
  const statuses = collab.findAllByProps({ role: 'status' }).map(node => node.props.children)
  assert.deepEqual(statuses, ['已写回 5 镜方案'])
  // Explicit CSS rules bound collaboration images so raw high-res photos never overflow
  const css = readFileSync(new URL('../dist/desk.css', import.meta.url), 'utf8')
  const imgBounds = css.match(/\.folio-collab-img,\.folio-collaboration img\{([^}]+)\}/)?.[1] || ''
  assert.match(imgBounds, /(?:^|;)max-width:100%(?:;|$)/)
  assert.match(imgBounds, /(?:^|;)max-height:180px(?:;|$)/)
  assert.match(imgBounds, /(?:^|;)object-fit:contain(?:;|$)/)
  row.unmount()
})
