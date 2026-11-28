import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = ['src/shell/prototype.css', 'src/shell/theme.css'].map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n')
const hiding = css.split('}').filter(rule => /display\s*:\s*none/.test(rule)).map(rule => rule.split('{')[0])

test('5a 第 1 项：工作台不再藏原生的思考、执行过程和用时行，只藏用量统计', () => {
  for (const native of ['data-process-activity', 'turn-process', 'data-chat-running', 'data-chat-group-part="reasoning"']) {
    assert.equal(hiding.some(selector => selector.includes(native)), false, native + ' 仍被藏起')
  }
  assert.ok(hiding.some(selector => selector.includes('data-composer-stat')), '底部用量统计继续藏')
  assert.equal(hiding.some(selector => /\[data-step-process\]:not\(/.test(selector)), false, '空过程组不再整块藏起')
})
