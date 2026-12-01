import test from 'node:test'
import assert from 'node:assert/strict'
import { filmHistoryRow } from '../src/film-history.js'
const platform = 'xiaohongshu'
const media = (id, extra) => ({id,path:'/'+id+'.mp4',file:id+'.mp4',source:id,role:'video',way:'talk',platform,...extra})
test('成稿卡按实际当前文件列出可播放的旧成片，切换平台、重复交付不会混入历史', () => {
  const old = media('03'), current = media('修订v2')
  const draft = {kinds:{xiaohongshu:{form:'video',way:'talk'}},media:[old,current,old,media('原片',{role:'take'}),media('另一稿型',{way:'clone'}),media('另一平台',{platform:'douyin'})],
    videos:{'xiaohongshu:talk':{path:current.path,name:current.source,way:'talk',version:2}}}
  const base = {key:'video:0', label:'成片',agent:'视频 Agent',tasks:[{id:'old',name:'03',state:'已回填',time:1}]}
  const row = filmHistoryRow(draft,platform,p=>p,base)
  assert.equal(row.history.length,1)
  assert.deepEqual(row.history[0],{kind:'video',src:'/03.mp4',name:'03'})
  assert.match(row.production,/修订v2/)
  assert.equal(row.tasks[0].name,'03')
  assert.equal(filmHistoryRow(draft,'douyin',p=>p),undefined)
  assert.equal(filmHistoryRow({...draft,media:[current]},platform,p=>p),undefined)
  const pending={...base,tasks:[...base.tasks,{name:'待交付',state:'已派单',time:2}]}
  assert.match(filmHistoryRow(draft,platform,p=>p,pending).production,/待交付/)
})

test('切到复刻稿型时，不把另一种做法仍在使用的老格式口播片当作历史', () => {
  const talk = media('旧口播',{way:undefined}), clone = media('新复刻',{way:'clone'})
  const draft = {kinds:{xiaohongshu:{form:'video',way:'clone'}},jobs:{xiaohongshu:{studio:'talking-head'}},
    media:[talk,clone],videos:{xiaohongshu:{path:talk.path},'xiaohongshu:clone':{path:clone.path,way:'clone'}}}
  assert.equal(filmHistoryRow(draft,platform,p=>p),undefined)
})

test('同一文件跨做法复用时保留明确属于本做法的旧版', () => {
  const old = media('03'), now = media('新口播')
  const draft = {kinds:{xiaohongshu:{form:'video',way:'talk'}},media:[old,{...old,id:'复用',way:'clone'},now],
    videos:{'xiaohongshu:talk':{path:now.path,way:'talk'},'xiaohongshu:clone':{path:old.path,way:'clone'}}}
  assert.deepEqual(filmHistoryRow(draft,platform,p=>p)?.history?.map(v=>v.src),['/03.mp4'])
})

test('最新已回填任务就是当前成片时，状态文案不重复拼接同名文件', () => {
  const old = media('v2'), current = media('v3')
  const draft = {
    kinds: { xiaohongshu: { form: 'video', way: 'clone' } },
    media: [{ ...old, way: 'clone' }, { ...current, way: 'clone' }],
    videos: { 'xiaohongshu:clone': { path: current.path, name: 'v3', way: 'clone', version: 3 } },
  }
  const base = { key: 'video:0', label: '成片', agent: '视频 Agent', tasks: [{ id: 't3', name: 'v3', state: '已回填', time: 3 }] }
  const row = filmHistoryRow(draft, platform, p => p, base)
  assert.equal(row.production, '已回填 · 当前成片 · v3')
})
