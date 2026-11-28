import test from 'node:test'
import assert from 'node:assert/strict'
import {indexOutcomes,jobOutcome} from '../src/shell/notifications.js'
const entry=(rpc,card)=>({event:{type:'user/message',data:{source:{kind:'user',rpcId:rpc},content:[{type:'text',text:'完成\n工作台回执 '+JSON.stringify({card})}]}}})
test('后台成片用宿主标记更新开始卡；用户相同文字不能冒充结果',()=>{
  const card={title:'成片已做好',summary:'已可播放'}
  indexOutcomes([entry('ordinary-id',card)]);assert.equal(jobOutcome('private1'),undefined)
  indexOutcomes([entry('dsh-wb:v1:video:private1',card)]);assert.deepEqual(jobOutcome('private1'),card)
})

