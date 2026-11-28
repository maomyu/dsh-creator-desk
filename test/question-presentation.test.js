import test from 'node:test'
import assert from 'node:assert/strict'
import { isSubmitControl, submitControlForPick } from '../src/shell/question-presentation.js'

const submit = (text = '提交', label = '', disabled = false) => ({ button: 'submit:' + text, text, label, disabled })

test('提交键认宿主可能改的文案，带 aria-label 的翻页键不算', () => {
  for (const text of ['提交', '确定', '确认', '发送', '回答', 'Submit', 'Confirm', 'Send', 'Answer', ' 提交 ']) {
    assert.equal(isSubmitControl({ text, label: '' }), true, text)
  }
  for (const text of ['跳过', '上一题', '下一题', '取消', '关闭', '']) {
    assert.equal(isSubmitControl({ text, label: '' }), false, text)
  }
  assert.equal(isSubmitControl({ text: '提交', label: '下一题' }), false)
})

test('单题卡选中后找到可点的原生提交键', () => {
  const target = submitControlForPick({ single: true, checked: true, buttons: [{ button: 'prev', text: '', label: '上一题', disabled: true }, submit()] })
  assert.equal(target?.button, 'submit:提交')
})

test('没选中、多题卡、提交键不可用时不自动提交', () => {
  assert.equal(submitControlForPick({ single: true, checked: false, buttons: [submit()] }), null)
  assert.equal(submitControlForPick({ single: false, checked: true, buttons: [submit()] }), null)
  assert.equal(submitControlForPick({ single: true, checked: true, buttons: [submit('提交', '', true)] }), null)
})

test('不把「下一题」「取消」和带标签的按钮当提交键', () => {
  const buttons = [submit('下一题'), submit('取消'), submit('提交', '下一题'), submit('Submit')]
  assert.equal(submitControlForPick({ single: true, checked: true, buttons })?.button, 'submit:Submit')
  assert.equal(submitControlForPick({ single: true, checked: true, buttons: buttons.slice(0, 3) }), null)
})

test('没有 footer 按钮时安静地返回空，交给兜底显示原生提交键', () => {
  assert.equal(submitControlForPick({ single: true, checked: true, buttons: [] }), null)
  assert.equal(submitControlForPick({} ), null)
})
