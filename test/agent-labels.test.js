import test from 'node:test'
import assert from 'node:assert/strict'
import { labelTargets, labelLeads } from '../src/shell/agent-labels.js'

const n = (kind, hasText = true, labeled = false) => ({ kind, hasText, labeled })

test('一问一答只标一次', () => {
  assert.deepEqual(labelTargets([n('user', false), n('assistant-step')]), [1])
})

test('一问多段回复只标第一段', () => {
  assert.deepEqual(labelTargets([n('user', false), n('assistant-step'), n('assistant-step')]), [1])
})

test('连续两问各标一次', () => {
  assert.deepEqual(labelTargets([n('user', false), n('assistant-step'), n('user', false), n('assistant-step')]), [1, 3])
})

test('已有标签不重复插', () => {
  assert.deepEqual(labelTargets([n('user', false), n('assistant-step', true, true)]), [])
})

test('上面没有可见对话项的标签是第一项', () => {
  assert.equal(labelLeads([false, false, true], 2), true)
  assert.equal(labelLeads([true, false, true], 2), false)
})
