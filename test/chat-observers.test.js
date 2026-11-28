import test from 'node:test'
import assert from 'node:assert/strict'
import { changesNodes } from '../src/shell/dom-changes.js'
import { watchJournalChanges } from '../src/shell/notifications.js'

test('流式输出只读取新增事件，宿主跳过版本或替换历史时重新读取', () => {
  let notify, snapshot = {revision:7, entries:['first','second']}
  const reads = [], source = {
    getSnapshot: () => snapshot,
    subscribe: fn => {notify = fn; return () => {notify = undefined}},
  }
  const stop = watchJournalChanges(source, (entries, reset) => reads.push({entries, reset}))
  notify()
  snapshot = {revision:8, entries:['first','second','token'], change:{entries:['token']}}
  notify()
  snapshot = {revision:9, entries:['replacement','history'], change:{entries:['history']}}
  notify()
  snapshot = {revision:12, entries:['rebuilt'], change:{entries:[]}}
  notify()
  assert.deepEqual(reads, [
    {entries:['first','second'],reset:true}, {entries:['token'],reset:false},
    {entries:['replacement','history'],reset:true}, {entries:['rebuilt'],reset:true},
  ])
  stop()
  assert.equal(notify, undefined)
})

test('挂载与卸载聊天节点和整棵对话树需要重查，更新文字不触发', () => {
  const node = (own, child) => ({nodeType:1, matches:s => s === own, querySelector:s => s === child ? {} : null})
  const change = (addedNodes = [], removedNodes = []) => [{addedNodes, removedNodes}]
  const flow = '[data-chat-flow-kind]'
  assert.equal(changesNodes(change([{nodeType:3}], [{nodeType:3}]), flow), false)
  assert.equal(changesNodes(change([node('p', null)]), flow), false)
  assert.equal(changesNodes(change([node(flow, null)]), flow), true)
  assert.equal(changesNodes(change([], [node('main', flow)]), flow), true)
})
