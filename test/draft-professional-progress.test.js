import test from 'node:test'
import assert from 'node:assert/strict'
import { draftCollaboration } from '../src/stage/draft-collaboration.js'
const platform = 'douyin'
const rows = d => draftCollaboration(d, platform, p => p)
const job = { requestId: 'one', hypitSessionId: 'worker', analysis: { ready: true } }
const draft = { remake: { douyin: job }, plans: { douyin: { shots: Array(26).fill({}) } } }
const stems = (status, tracks = [], p = platform) => ({ platform: p, tasks: [{ id: 'split', status, sourceRole: 'take' }], tracks })
test('26 committed shots are reported as a plan', () => {
  const view = rows({ ...draft, previewAnalysisCurrent: true })
  assert.deepEqual(view.map(r => [r.label,r.agent,r.tasks[0].state]), [['逐镜方案','视频工作台','已写回 26 镜方案']])
})
test('old input cannot claim plan completion', () => assert.equal(rows({ ...draft, previewAnalysisCurrent: false })[0].tasks[0].state,'原片已更新'))
test('submitted analysis and analysis error stay distinct', () => {
  for (const [extra,state] of [[{},'已提交分析'],[{ analysisError: '原因' },'分析失败']]) {
    assert.equal(rows({ remake: { douyin: { requestId: 'one', ...extra } } })[0].tasks[0].state,state)
  }
})
test('running and interrupted separation show on original recording', () => {
  for (const [status,state] of [['running','正在分轨'],['interrupted','分轨已中断']]) {
    const [row] = rows({previewStems: stems(status)})
    assert.equal(row.label,'录制分轨')
    assert.equal(row.tasks[0].state,state)
  }
})
test('only actual separation tracks count as complete and do not imply narration', () => {
  assert.equal(rows({previewStems: stems('done')})[0].tasks[0].state,'未找到可用分轨')
  const view = rows({previewStems: stems('done',[{sourceRole:'take',file:'/old.wav'}])})
  assert.deepEqual(view.map(r => [r.label,r.tasks[0].state]),[['录制分轨','分轨已完成']])
})
test('other platform and empty draft have no phantom tasks', () => {
  assert.deepEqual(rows({previewStems: stems('running',[],'xiaohongshu')}),[])
  assert.deepEqual(rows({}),[])
})
