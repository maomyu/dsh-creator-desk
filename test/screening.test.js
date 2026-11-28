import test from 'node:test'
import assert from 'node:assert/strict'
import { chapterTarget } from '../src/shell/screening.js'

test('the shared player handles empty and single-chapter video metadata', () => {
  assert.equal(chapterTarget([], 4, 'l'), 0)
  assert.equal(chapterTarget([{start:0,end:5}], 4, 'j'), 0)
})
