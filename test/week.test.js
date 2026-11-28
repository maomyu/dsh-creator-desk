import test from 'node:test'
import assert from 'node:assert/strict'
import {thisWeek} from '../src/week.js'
import {deskGuide} from '../src/tools.js'
import {withResponseCard} from '../src/response-card.js'
import {isSubmitControl} from '../src/shell/question-presentation.js'
import {callArgs,isRead} from '../src/shell/card-policy.js'

const wed = new Date(2026,10,18,12)
const slot = {id:'s',draftId:'draft',platform:'douyin',title:'周末复习',status:'planned',at:new Date(2026,10,18,20).toISOString()}
const published = {...slot,status:'published',publishedAt:new Date(2026,10,15,23,59).toISOString()}

test('空首页与未开始的选题，隐藏所有空分组', () => {
  const w=thisWeek({ideas:[{id:'a',status:'writing',text:'已经在写'}]},wed)
  assert.deepEqual([w.waiting,w.running,w.ideas,w.days],[[],[],[],[]])
})
test('只列今天待发，日历跨月按本地周一到周日收录', () => {
  const sun=new Date(2026,10,1,20)
  const thisSunday={...slot,at:sun.toISOString()}
  const w=thisWeek({schedule:[thisSunday,{...slot,at:new Date(2026,10,2).toISOString()}]},sun)
  assert.equal(w.days.length,7);assert.equal(w.days[0].label,'一 26')
  assert.equal(w.days[6].today,true);assert.equal(w.waiting.length,1)
  assert.match(w.waiting[0].prompt,/周末复习.*视频/)
  assert.doesNotMatch(w.waiting[0].text, /抖音|小红书/)
})
test('同稿两份视频的待审条目保留各自版本路由', () => {
  const draft = {id:'draft',title:'同一个选题',platform:'douyin',
    kinds:{douyin:{form:'video',way:'clone'},xiaohongshu:{form:'video',way:'clone'}},
    versions:{douyin:[{body:{shots:[{line:'甲'}]}}],'xiaohongshu:video':[{body:{shots:[{line:'乙'}]}}]},
    videos:{'douyin:clone':{path:'/media/a.mp4',way:'clone'},'xiaohongshu:clone':{path:'/media/b.mp4',way:'clone'}},
    remake:{douyin:{production:{stage:'review'}},xiaohongshu:{production:{stage:'review'}}}}
  const entries = thisWeek({drafts:[draft]}, wed).waiting.filter(r => r.type === 'film')
  assert.deepEqual(entries.map(r => [r.draftId,r.platform]).sort(), [['draft','douyin'],['draft','xiaohongshu']])
  assert.ok(entries.every(r => !/抖音|小红书/.test(r.text + r.note + r.prompt)))
})
test('发布满三个自然日提示复盘，零收藏也算已录入，区分平台', () => {
  const run=(works,now=wed)=>thisWeek({schedule:[published],works},now).waiting
  assert.equal(run([],new Date(2026,10,17,23)).length,0)
  assert.equal(run([]).length,1)
  assert.equal(run([{platform:'douyin',title:slot.title,collects:0}]).length,0)
  assert.equal(run([{platform:'xiaohongshu',title:slot.title,collects:8}]).length,1)
})
test('已有出图和制作才计入后台，失败和完成的任务不计入', () => {
  const image={id:'1',title:'配图',making:{done:1,total:4,role:'page'}}, film={id:'2',title:'剪辑',remake:{douyin:{production:{stage:'building'}}}}
  const w=thisWeek({drafts:[image,film,{...image,making:{done:4,total:4}},{...image,making:{done:1,total:4,error:'失败'}},{...film,remake:{douyin:{production:{stage:'failed'}}}}]},wed)
  assert.deepEqual(w.running.map(r=>r.type),['image','video'])
})
test('首页日期、短标题和已导出的发布包按原型措辞',()=>{
  const now=new Date(2026,10,18,9)
  const draft={id:'draft',title:'在职备考公基',packages:[{platform:'xiaohongshu',directory:'/export'}]}
  const today={id:'s',draftId:'draft',platform:'xiaohongshu',title:'在职备考公基',shortTitle:'公基',status:'planned',at:new Date(2026,10,18,20).toISOString()}
  const midnight={id:'n',draftId:'draft',platform:'xiaohongshu',title:'冷萃复习法',status:'planned',at:new Date(2026,10,20).toISOString()}
  const w=thisWeek({drafts:[draft],schedule:[today,midnight]},now)
  assert.equal(w.date,'11 月 18 日 周三')
  assert.equal(w.waiting[0].action,'打开发布包')
  assert.match(w.waiting[0].note,/发布包已经导好/)
  assert.equal(w.days.find(day=>day.today).slots[0].title,'公基')
  assert.equal(w.days.flatMap(day=>day.slots).find(item=>item.title==='冷萃复习法').time,'')
})
test('首页会话只给日期和待办资料，不再要求主动开场',()=>{
  const w=thisWeek({schedule:[slot]},wed)
  const guide=deskGuide({kind:'desk'},{},w)
  assert.match(guide,/周末复习/);assert.match(guide,/今天是11 月 18 日 周三/)
  assert.doesNotMatch(guide,/今天有哪些事|主动开场|今天没有要你处理的/)
  assert.match(guide,/6 行/)
  assert.match(guide,/desk_draft\(op="find",title=标题\)/)
})
test('原片回执按原型写时长、镜数和旁白', () => {
  const card = withResponseCard('desk_origin', {op:'obtain', platform:'douyin'}, {
    available:true, kind:'video', duration:34, count:9, platform:'douyin', narration:{status:'ready'},
  })
  assert.equal(card.card.title, '取到原片')
  assert.equal(card.card.summary, '0:34 · 9 镜 · 旁白已识别')
})
test('提问卡提交键认按钮自己的文字，不靠 footer 最后一项', () => {
  const footer = [
    {text:'', label:'上一题'},
    {text:'', label:'下一题'},
    {text:'跳过', label:''},
    {text:'提交', label:''},
  ]
  assert.deepEqual(footer.map(isSubmitControl), [false, false, false, true])
  assert.equal(isSubmitControl({text:'提交', label:'下一题'}), false)
  assert.equal([...footer, {text:'取消', label:''}].findIndex(isSubmitControl), 3)
})
test('宿主把 op 放在 args.text 时，获取原片仍算出回执', () => {
  const block = {args:{text:key => key === 'op' ? 'obtain' : ''}}
  assert.equal(callArgs(block).op, 'obtain')
  assert.equal(isRead('desk_origin', callArgs(block)), false)
  assert.equal(isRead('desk_origin', {}), true)
})
test('本周顶栏状态写等你处理的件数', async () => {
  const { weekStatus } = await import('../src/week-status.js')
  assert.equal(weekStatus(3), '3 件事等你')
  assert.equal(weekStatus(0), '')
})
