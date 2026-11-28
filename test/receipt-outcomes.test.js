import test from 'node:test'
import assert from 'node:assert/strict'
import {withResponseCard} from '../src/response-card.js'
import {cardText,isRead,outcomeGuide} from '../src/shell/card-policy.js'
import {olderStatusRows} from '../src/shell/notifications.js'

test('读取同一稿件不生成回执，也不修改返回的数据',()=>{
  for(const op of ['get','find','list']){const result={draftId:'draft-7',title:'晚饭'};assert.equal(withResponseCard('desk_draft',{op},result),result)}
})
test('同一轮同一成果只显示最后一张，不合并不同稿件或下轮结果',()=>{
  const row=(turn,id,element)=>({turn,statusKey:withResponseCard('desk_write',{draftId:id},{show:{id,part:'copy'}}).statusKey,element})
  assert.deepEqual(olderStatusRows([row(1,'a','旧'),row(1,'b','独立'),row(1,'a','新'),row(2,'a','下一轮')]),['旧'])
})
test('工具内部编号仍可传给下次调用，展示文案保留完整签名链接',()=>{
  const link='https://example.org/p?xsec_token=a_b&xsec_source=c'
  const fields={draftId:'draft-X',project:'/tmp/private-dir',quoteId:'price-X',jobId:'job-X'}
  assert.equal(cardText('draft-X /tmp/private-dir private-dir price-X job-X '+link,fields),link)
  assert.equal(fields.quoteId,'price-X')
})
test('查询制作进度和环境不会生成成果，缺少环境时要求直接告知',()=>{
  for(const op of ['state','check','projects'])assert.equal(isRead('video_remake',{op}),true)
  assert.match(outcomeGuide,/两个或更多真实选择/);assert.match(outcomeGuide,/禁止弹单选项/)
})

