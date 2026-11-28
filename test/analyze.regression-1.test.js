import test from 'node:test'
import assert from 'node:assert/strict'
import { shotsFrom } from '../src/analyze/index.js'

// Regression: ISSUE-007 — half-second hard cuts collapsed into a single long shot.
// Found by /qa on 2026-11-17
// Report: .gstack/qa-reports/qa-report-creator-desk-2026-11-17.md
test('keeps real half-second shots and merges the trailing flash', () => {
  const cuts = [3.733, 4.433, 4.967, 5.467, 6.033, 6.533, 7.067, 7.567, 8.1, 8.6]
  const result = shotsFrom(cuts, 8.733)
  assert.equal(result.length, 10)
  assert.deepEqual(result[1], { start: 3.73, end: 4.43 })
  assert.deepEqual(result[9], { start: 8.1, end: 8.73 })
})
