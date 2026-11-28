import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { DeskStore, narrationHistory } from '../src/desk.js'
import { resultVersions } from '../src/result-model.js'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: { resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), contents: `export { Showcase, assetRows } from './showcase.jsx'` },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react'],
})
const module = { exports: {} }
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module, module.exports, require)
const { Showcase, assetRows } = module.exports
const h = React.createElement
globalThis.document ??= { baseURI: 'http://127.0.0.1:8850/' }
globalThis.matchMedia ??= () => ({ matches: false })

const video = { at: '2026-11-18T12:10:00Z', words: 4, body: { title: '复习法', shots: [{ line: '第一句' }] } }
const draft = {
  id: 'draft-1', title: '复习法', platform: 'douyin', updatedAt: video.at,
  versions: { douyin: [video], xiaohongshu: [], wechat: [] }, current: { douyin: 0, xiaohongshu: -1, wechat: -1 },
  kinds: { douyin: { form: 'video', way: 'clone' } },
  refs: { douyin: { video: '/m/ref.mp4', duration: 31, shots: [{ path: '/m/s1.jpg' }] } },
  videos: { 'douyin:clone': { path: '/m/film.mp4', version: 1, way: 'clone' } },
  media: [{ id: 'm1', role: 'video', platform: 'douyin', way: 'clone', path: '/m/film.mp4', at: video.at },
    { id: 't1', role: 'take', platform: 'douyin', path: '/m/take.mp4', at: video.at }],
  remake: { douyin: { production: { stage: 'review' }, audio: {
    narration: { file: '/m/n2.wav', label: '温柔女声 · 12 秒', by: '声音工作台' },
    narrations: [{ file: '/m/n1.wav', label: '沉稳男声 · 11 秒' }, { file: '/m/n2.wav', label: '温柔女声 · 12 秒' }],
    bgm: { file: '/m/bgm.wav', label: '原片去人声轨' } } } },
}

test('5a 第 4 项：原片、本人录制、成片、伴奏、原片人声、每一版旁白，文件在就有一行；采用中标在当前旁白', () => {
  const version = resultVersions(draft).find(v => v.platform === 'douyin')
  const rows = assetRows(draft, version, [{ id: 'k:vocals', label: '原片人声', file: '/m/vocals.wav', seconds: 30 }])
  assert.deepEqual(rows.map(r => r.name), ['原片', '本人录制', '成片 v1', '伴奏', '原片人声', '旁白 v1', '旁白 v2'])
  assert.ok(rows.every(r => r.file))
  assert.equal(rows.find(r => r.name === '旁白 v2').adopted, true)
  assert.equal(rows.find(r => r.name === '旁白 v1').adopted, false)
  assert.match(rows.find(r => r.name === '成片 v1').description, /待你看/)
})

test('5a 第 4 项：▶ 就地出 audio / video（api/file?path=），视频行能放进大播放器；大播放器在成片 / 原片 / 本人录制之间切换', async () => {
  const calls = []
  let row
  await act(async () => { row = create(h(Showcase, { draft, api: async (x) => { calls.push(x); return x.op === 'draft-stems' ? { stems: [{ id: 'k:vocals', label: '原片人声', file: '/m/vocals.wav' }] } : {} }, suggest: async () => {}, say: () => {}, load: async () => {} })) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  assert.ok(calls.some(c => c.op === 'draft-stems'))
  const sources = row.root.findByProps({ 'aria-label': '大播放器放哪个' }).findAllByType('button')
  assert.deepEqual(sources.map(b => b.children[0]), ['成片', '原片', '本人录制'])
  const player = () => row.root.findByProps({ className: 'wb-player' }).props['aria-label']
  assert.match(player(), /^成片 v1/)
  await act(async () => sources[1].props.onClick())
  assert.match(player(), /^原片/)
  const play = row.root.findByProps({ 'aria-label': '播放原片人声' })
  await act(async () => play.props.onClick())
  const audio = row.root.findByType('audio')
  assert.equal(audio.props.src, 'http://127.0.0.1:8850/api/file?path=' + encodeURIComponent('/m/vocals.wav'))
  const big = row.root.findByProps({ 'aria-label': '放进大播放器：本人录制' })
  await act(async () => big.props.onClick())
  assert.equal(player(), '本人录制')
  const playFilm = row.root.findByProps({ 'aria-label': '播放成片 v1' })
  await act(async () => playFilm.props.onClick())
  assert.equal(row.root.findAll(n => n.type === 'video' && n.props.className === 'md-result-asset-media').length, 1)
})

test('5a 第 4 项：声音工作台写回新旁白不覆盖旧版，存成列表；重写同一文件不重复', async () => {
  assert.deepEqual(narrationHistory({ narration: { file: '/a' } }, { file: '/b' }).map(x => x.file), ['/a', '/b'])
  assert.deepEqual(narrationHistory({ narrations: [{ file: '/a' }, { file: '/b' }], narration: { file: '/b' } }, { file: '/a' }).map(x => x.file), ['/b', '/a'])
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-5a-nar-')))
  const idea = await desk.addIdea({ text: '复习法' })
  const d = await desk.openDraft({ ideaId: idea.id })
  await desk.noteRemakeAudio(d.id, 'douyin', 'narration', { file: '/n1.wav', label: '第一版', seconds: 10, by: '声音工作台' })
  await desk.noteRemakeAudio(d.id, 'douyin', 'narration', { file: '/n2.wav', label: '第二版', seconds: 11, by: '声音工作台' })
  const audio = (await desk.draft(d.id)).remake.douyin.audio
  assert.equal(audio.narration.file, '/n2.wav')
  assert.deepEqual(audio.narrations.map(x => x.label), ['第一版', '第二版'])
})

test('5a 第 5 项：接回的成片写进这一篇的说明，agent 知道成片在、待用户看', async () => {
  const { filmLine } = await import('../src/tools.js')
  assert.match(filmLine({ videos: { 'douyin:clone': { path: '/x.mp4', version: 1, review: true } }, remake: { douyin: { production: { stage: 'review' } } } }), /抖音成片 v1（已挂回稿子，待用户看，还没采用）/)
  assert.equal(filmLine({ videos: {} }), '')
})

test('给 agent 的说明要求思考过程也用中文（本周、这一篇、拆解）', async () => {
  const { deskGuide } = await import('../src/tools.js')
  for (const d of [{ kind: 'desk' }, { kind: 'study', title: 'x', sample: {} }, { id: 'd', title: 'x', platform: 'douyin', versions: {}, current: {}, kinds: {} }]) assert.match(deskGuide(d, {}, null), /思考过程也用中文/)
})
