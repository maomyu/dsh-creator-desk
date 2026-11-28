import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { draftProgress, resultVersions } from '../src/result-model.js'
import { putInComposer } from '../src/native-input.js'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: { resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), contents: `
    export { WorkbenchReceipt, watchWorkbenchReceipts, watchWorkbenchAgentLabels } from './shell/receipt.jsx'
    export { indexOutcomes } from './shell/notifications.js'
    export { DraftWelcome, WeekContent } from './week.jsx'
    export { Showcase, VersionCards } from './showcase.jsx'
  ` },
  bundle:true, platform:'node', format:'cjs', write:false, external:['react'],
})
const module = { exports: {} }
new Function('module','exports','require',compiled.outputFiles[0].text)(module,module.exports,require)
const { WorkbenchReceipt, watchWorkbenchReceipts, watchWorkbenchAgentLabels, indexOutcomes, Showcase, VersionCards } = module.exports
const h = React.createElement
const config = { name:'自媒体工作台', accent:'desk' }
const payload = result => ({ sessionId:'own', phase:'result', block:{ content:[{ type:'text', text:JSON.stringify(result) }] } })
const strings = row => JSON.stringify(row.toJSON())
const url = 'https://www.xiaohongshu.com/explore/6a1ae02200000000350244d9?xsec_token=a%2Bb%3D&xsec_source=pc_search'

test('回执仅显示 card 字段，过滤注册工具名但保留完整签名链接和普通下划线词', () => {
  const summary = `已调用 desk_write 及 dshdesk-draft。界面用 crop_guide；链接：${url}`
  const row = create(h(WorkbenchReceipt, { config, props:payload({ ignored:'原始工具数据不可见',
    show:{ kind:'draft', id:'draft-1', part:'copy' }, card:{ title:'文案已存', summary, by:'声音工作台' } }),
    toolNames:new Set(['desk_write','pc_search']) }))
  assert.equal(row.root.findByProps({className:'wb-receipt-summary'}).children.join(''), `已调用  及 。界面用 crop_guide；链接：${url}`)
  assert.match(strings(row), /文案已存|声音工作台/)
  assert.doesNotMatch(strings(row), /desk_write|dshdesk-draft|原始工具数据/)
})

test('没有成果卡的读取不占对话行', () => {
  assert.equal(create(h(WorkbenchReceipt,{config,props:payload({title:'根字段',summary:'不应展示'})})).toJSON(),null)
})

test('复刻请求默认在当前对话显示实际发送正文、接收和运行记录', async () => {
  const requests = [], opened = []
  const remakeConfig = {
    ...config,
    remakeProgress: async input => {
      requests.push(input)
      return { stage: 'analysing', project: '/video', sessionId: 'video-session',
        handoff: { from: '自媒体工作台', to: '视频工作台', text: '这是此次发送的完整任务。' },
        steps: [{ text: '视频工作台收到本轮消息' }, { text: '正在读取原片时间线' }] }
    },
    videoProject: (project, id) => () => opened.push({ project, id }),
  }
  const toolResult = payload({ started: true, draftId: 'draft', platform: 'douyin', jobId: 'job', statusKey: 'remake',
    card: { title: '开始分析原片' } })
  Object.assign(toolResult.block, { name: 'video_remake', args: { text: key => key === 'op' ? 'start' : '' } })
  let row
  await act(async () => { row = create(h(WorkbenchReceipt, { config: remakeConfig, props: toolResult })) })
  assert.match(strings(row), /正在分析原片和编排分镜.*自媒体工作台.*视频工作台.*完整任务.*收到本轮消息.*正在读取原片时间线/)
  assert.doesNotMatch(strings(row), /百分比|\/video/)
  assert.equal(requests[0].sessionId, 'own')
  const button = label => row.root.findAllByType('button').find(node => node.props.children === label)
  assert.equal(button('交接消息'), undefined)
  button('查看视频工作台对话').props.onClick()
  assert.deepEqual(opened, [{ project: '/video', id: 'video-session' }])
  await act(async () => row.unmount())
})

test('已写好的逐镜方案和实际发送正文能在原对话同时看', async () => {
  const requests = []
  const remakeConfig = {
    ...config,
    remakeProgress: async input => {
      requests.push(input)
      return { stage: 'analysis-ready', ...(input.review && { review: { shots: [{ number: 1,
        time: '0:00.00–0:05.70', original: '原片开头展示四个页面', purpose: '用结果开场',
        picture: '切到工作台实录', line: '开头口播', source: '本地素材', status: '待补素材',
      }] } }), handoff: '原始交接正文' }
    },
  }
  const props = payload({ started: true, draftId: 'draft', platform: 'douyin', jobId: 'job' })
  Object.assign(props.block, { name: 'video_remake', args: { text: key => key === 'op' ? 'start' : '' } })
  let row
  await act(async () => { row = create(h(WorkbenchReceipt, { config: remakeConfig, props })) })
  const button = label => row.root.findAllByType('button').find(node => node.props.children === label)
  assert.equal(requests[0].review, false)
  await act(async () => button('逐镜方案').props.onClick())
  assert.equal(requests.at(-1).review, true)
  const shot = row.root.findByType('li')
  assert.match(shot.findByProps({ 'aria-label': '原片' }).findAllByType('p').at(-1).children.at(-1), /用结果开场/)
  assert.match(strings(row), /切到工作台实录.*开头口播.*本地素材 · 待补素材/)
  assert.equal(row.root.findAllByType('input').length, 0)
  assert.match(strings(row), /原始交接正文/)
  await act(async () => row.unmount())
})

test('语音和配图把发送内容、实际运行和失败直接留在对话', async () => {
  const voice = payload({ jobId: 'voice-job', handoff: { from: '自媒体工作台', to: '声音工作台', text: '念这一段实际旁白。', attachments: ['片段.mp4'] } })
  Object.assign(voice.block, { name: 'voice_narrate', arguments: { op: 'start' } })
  const pictures = payload({ jobId: 'image-job', draftId: 'draft', started: true })
  Object.assign(pictures.block, { name: 'desk_pictures', arguments: { op: 'start' } })
  const readers = {
    ...config, voiceProgress: async ({ sessionId, jobId }) => {
      assert.equal(sessionId, 'own'); assert.equal(jobId, 'voice-job')
      return { stage: 'failed', steps: [{ text: '已提交配音' }], error: '没有生成音频' }
    },
    pictureProgress: async ({ sessionId, jobId, draftId }) => {
      assert.deepEqual([sessionId, jobId, draftId], ['own', 'image-job', 'draft'])
      return { stage: 'done', items: [{ slot: 0, stages: ['sending', 'accepted', 'returned'],
        handoff: { from: '自媒体工作台', to: '生图工作台', text: '真实提示词：灰蓝色封面' } }] }
    },
  }
  let row
  await act(async () => { row = create(h(WorkbenchReceipt, { config: readers, props: voice })) })
  assert.match(strings(row), /念这一段实际旁白.*片段.mp4.*已提交配音.*没有生成音频/)
  await act(async () => row.update(h(WorkbenchReceipt, { config: readers, props: pictures })))
  assert.match(strings(row), /真实提示词：灰蓝色封面.*正在发送 → 生图工作台已接收，正在生成 → 已回填成稿/)
  await act(async () => row.unmount())
})

test('视频制作完成的历史回执在原稿中定位成片，制作中不显示预览入口', async () => {
  const calls = [], opened = []
  const remakeConfig = { ...config, remakeProgress: async input => {
    calls.push(input)
    return { stage: 'review', filmReady: input.jobId === 'completed-build', project: '/video' }
  }, videoProject: () => () => { throw Error('不应跳走') }, showRemakeFilm: (...args) => opened.push(args) }
  const build = jobId => {
    const props = payload({ started: true, draftId: 'draft', platform: 'xiaohongshu', jobId })
    Object.assign(props.block, { name: 'video_build', args: { text: key => key === 'op' ? 'start' : '' } })
    return h(WorkbenchReceipt, { config: remakeConfig, props })
  }
  indexOutcomes([{ event: { type: 'user/message', data: { source: { kind: 'user', rpcId: 'dsh-wb:v1:video:completed-build' },
    content: [{ type: 'text', text: '工作台回执 {"card":{"title":"成片已交回","summary":"待查看"}}' }] } } }])
  let row
  await act(async () => { row = create(build('completed-build')) })
  assert.match(strings(row), /成片已交回|在成稿查看/)
  assert.deepEqual(calls.map(({ jobId, build, sessionId }) => [jobId, build, sessionId]), [['completed-build', true, 'own']])
  await act(async () => row.root.findByType('button').props.onClick())
  assert.deepEqual(opened, [['draft', 'xiaohongshu', 'own']])
  await act(async () => row.update(build('waiting-build')))
  assert.match(strings(row), /正在将成片交回成稿/)
  assert.equal(row.root.findAllByType('button').length, 0)
  await act(async () => row.unmount())
})

test('注册的回执插槽只渲染所属会话，切换后撤销覆盖', () => {
  const registered = new Map()
  const scopes = { slots:{
    inject(_slot, fn) { const key=fn(); return () => registered.delete(key) },
    register({key},view) { registered.set(key,view); return key },
  } }
  const entries = [{event:{type:'tool/call',data:{name:'desk_write'}}}]
  const source = { getSnapshot:() => ({ revision:1, entries }), subscribe:() => () => {} }
  const sessions = { binding:() => ({eventSource:source}), list:{subscribe:() => () => {}} }
  const Receipt = ({props}) => h(WorkbenchReceipt,{config,props})
  const dispose = watchWorkbenchReceipts(scopes, sessions, 'own', Receipt)
  const view = registered.get('desk_write')
  assert.ok(create(h(view,payload({card:{title:'成稿'}}))).toJSON())
  assert.equal(create(h(view,{...payload({card:{title:'成稿'}}),sessionId:'ordinary'})).toJSON(),null)
  dispose()
  assert.equal(registered.size,0)
})

const note = { at:'2026-11-18T12:00:00Z', words:14, body:{ title:'下班后 30 秒复习法', body:'原正文', pages:[{heading:'封面'},{heading:'第二页'}] } }
const video = { at:'2026-11-18T12:10:00Z', words:14, body:{ title:note.body.title, shots:[{line:'旁白'}] } }
const draft = { id:'draft-1', title:note.body.title, platform:'xiaohongshu', updatedAt:note.at,
  versions:{ xiaohongshu:[note], douyin:[video], wechat:[] }, current:{ xiaohongshu:0,douyin:0,wechat:-1 },
  kinds:{ douyin:{form:'video',way:'clone'} } }

test('只渲染已有版本卡，加平台提示不可点；切换只更新展示', async () => {
  const picked=[]
  const row=create(h(VersionCards,{versions:resultVersions(draft),selected:'xiaohongshu',onPick:key=>picked.push(key)}))
  const buttons=row.root.findAllByType('button')
  assert.equal(buttons.length,2)
  assert.match(strings(row), /抖音 · 视频.*小红书 · 图文/)
  assert.equal(buttons.find(button=>button.props['aria-pressed']).findByType('span').children[0],'小红书 · 图文')
  assert.equal(row.root.findByProps({className:'md-result-version md-result-add'}).props.onClick,undefined)
  await act(async () => buttons[0].props.onClick())
  assert.deepEqual(picked,['douyin'])
})

test('点第 2 张往当前原生草稿填一句，切换版本不问宿主', async () => {
  const prompts=[], remote=[]
  const binding = {ctx:{}}
  const ctx={get(name) {
    return name==='sessions' ? {binding:()=>binding} : {input:{
      for:()=>({state:{getSnapshot:()=>({draft:''})},focus:()=>{}}),
      requestDraftInitialization(received,opts){ assert.equal(received,binding); prompts.push(opts); return 'applied' },
    }}
  }}
  const row=create(h(Showcase,{draft,api:(...args)=>remote.push(args),
    suggest:text=>putInComposer(ctx,'own',text,{append:true,isCurrent:()=>true})}))
  const pages=row.root.findAll(node=>node.type==='button' && node.props.className==='md-result-page')
  await act(async () => pages[1].props.onClick())
  assert.deepEqual(prompts,[{prompt:'第 2 张：',whenDraftExists:'append'}])
  const card=row.root.findAll(node=>node.type==='button' && node.props.className==='md-result-version')[0]
  await act(async () => card.props.onClick())
  assert.equal(row.root.findByProps({'aria-label':'第 1 段旁白'}).props.value,'旁白')
  assert.deepEqual(remote,[])
})

test('顶栏取稿件进度，能区分原片、方案、待看成片和定稿', () => {
  const refs={ douyin:{ video:'/ref.mp4',shots:[{}] } }
  const base={ platform:'douyin', refs, kinds:draft.kinds }
  assert.equal(draftProgress({}),'还没开始')
  assert.equal(draftProgress({versions:{xiaohongshu:[note]},current:{xiaohongshu:0}}),'文案已保存')
  assert.equal(draftProgress(base),'原片已取到')
  assert.equal(draftProgress({...base,plans:{douyin:{shots:[]}}}),'方案待确认')
  assert.equal(draftProgress({...base,plans:{douyin:{shots:[],final:true}}}),'方案已定稿')
  assert.equal(draftProgress({...base,remake:{douyin:{production:{stage:'building'}}}}),'制作中')
  const made={...base,videos:{'douyin:clone':{path:'/final.mp4',way:'clone'}}}
  assert.equal(draftProgress(made),'成片待你看')
  assert.equal(draftProgress({...made,remake:{douyin:{production:{stage:'accepted'}}}}),'已定稿')
})

test('新对话询问内容形式，首页操作只回填对应文字', async () => {
  const texts=[], suggest=text=>texts.push(text)
  const welcome=create(h(module.exports.DraftWelcome,{suggest}))
  const chips=welcome.root.findAllByType('button')
  assert.equal(chips.length,0)
  assert.match(strings(welcome), /想做图文、视频还是长文/)
  const week={date:'11月18日',waiting:[{type:'film',text:'已完成',prompt:'看看成片',action:'去看'}],running:[],ideas:[{id:'a',title:'午休'}],days:[]}
  const home=create(h(module.exports.WeekContent,{suggest,week}))
  for (const button of home.root.findAllByType('button')) await act(async()=>button.props.onClick())
  assert.deepEqual(texts,['看看成片','写这篇：午休'])
  assert.equal(home.root.findAllByType('section').length,2)
})

test('不要旁白或伴奏时成稿显示已作出的选择，已有旧台词也不再显示为待生成',()=>{
  const work={...draft,remake:{douyin:{audio:{noNarration:true,noBgm:true}}}}
  const row=create(h(Showcase,{draft:work,params:{platform:'douyin'},api:async()=>({}),load:()=>{},suggest:()=>{},dock:{}}))
  assert.match(strings(row),/这一版不要旁白/);assert.match(strings(row),/这一版不要伴奏/)
})
test('没有可以定位的成果时，回执没有跳转按钮或跳转文字',()=>{
  const row=create(h(WorkbenchReceipt,{config,props:payload({card:{title:'文案已存',summary:'一句话'},show:{kind:'draft',id:'missing',part:'shots'}})}))
  assert.doesNotMatch(strings(row),/查看成果/);assert.equal(row.root.findAllByType('button').length,0)
})

test('离开对话时暂停测量历史，重开时只补测一次', t => {
  let observe, draw, open = true, scans = 0
  const previous = Object.fromEntries(['MutationObserver','requestAnimationFrame','cancelAnimationFrame'].map(k => [k, globalThis[k]]))
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  })
  globalThis.MutationObserver = class {
    constructor(fn) { observe = fn }
    observe() {}
    disconnect() {}
  }
  globalThis.requestAnimationFrame = fn => { draw = fn; return 1 }
  globalThis.cancelAnimationFrame = () => { draw = undefined }
  const root = {
    nodeType:1, matches:() => false, hasAttribute:key => key === 'data-rope-active',
    dataset:{get ropeView() { return open ? 'chat' : 'directory' }},
    querySelectorAll:() => { scans++; return [] },
  }
  const frame = () => { const fn = draw; draw = undefined; fn?.() }
  const toggle = () => {
    open = !open
    observe([{type:'attributes',target:root,addedNodes:[],removedNodes:[]}])
    frame()
  }
  const stop = watchWorkbenchAgentLabels(root, '写稿 Agent')
  for (let i=0; i<6; i++) toggle()
  assert.equal(scans, 1)
  toggle()
  observe([{type:'childList',target:root,addedNodes:[{nodeType:1,matches:() => true}],removedNodes:[]}])
  frame()
  assert.equal(scans, 1)
  toggle()
  assert.equal(scans, 2)
  stop()
})
