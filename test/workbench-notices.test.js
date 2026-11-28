import test from 'node:test'
import assert from 'node:assert/strict'
import {noticeIds, olderStatusRows} from '../src/shell/notifications.js'
import {resultShots} from '../src/result-model.js'
import {thisWeek} from '../src/week.js'
const event=(id,rpcId,kind='user')=>({event:{type:'user/message',data:{id,source:{kind,rpcId},content:[{text:'今天有哪些事等我处理？'}]}}})
test('同一句话只隐藏打了宿主标记的输入',()=>{
  assert.deepEqual([...noticeIds([event('typed','user-id'),event('auto','dsh-wb:v1:week:session'),event('context','dsh-wb:v1:week:x','runtime-context')])],['auto'])
})
test('后台结果和开场标记都通过原生消息 id 识别',()=>{
  assert.deepEqual([...noticeIds([event('job','dsh-wb:v1:video:17'),event('no-id',null)])],['job'])
})
test('状态回执只合并同轮同稿的查询，保留最新一次',()=>{
  const rows=[[1,'a',1],[1,'b',2],[1,'a',3],[2,'a',4]].map(([turn,statusKey,element])=>({turn,statusKey,element}))
  assert.deepEqual(olderStatusRows(rows),[1])
})
test('逐镜按钮显示短名，保留完整提示词供悬停',()=>{
  const shots=[{mine:'一段非常非常长的关于光线和构图的指令',theirs:'窗边倒茶',prompt:'细致的摄影说明',source:'code'}]
  const [s]=resultShots({media:[]},{platform:'douyin',plan:{shots}})
  assert.equal(s.description,'窗边倒茶');assert.match(s.detail,/细致的摄影说明/);assert.equal(s.prompt,'第 1 镜（窗边倒茶）：')
})
test('长镜头描述按字符截到十二字，不拆代理对',()=>{
  const [s]=resultShots({},{platform:'douyin',plan:{shots:[{mine:'🎥'.repeat(20),source:'code'}]}})
  assert.equal(s.description,'🎥'.repeat(12))
})
test('未采用的后台成片出现在本周等待处理',()=>{
  const draft={title:'茶',kinds:{douyin:{way:'clone',form:'video'}},plans:{douyin:{shots:[]}},remake:{douyin:{production:{stage:'review'}}}}
  assert.match(thisWeek({drafts:[draft]}).waiting[0].text,/成片好了/)
})
