import test from 'node:test'
import assert from 'node:assert/strict'
import { jobOf } from '../src/flow.js'

// Regression: ISSUE-006 — an analysis-only Hypit project hid the Start Production button.
// Found by /qa on 2026-11-17
// Report: .gstack/qa-reports/qa-report-creator-desk-2026-11-17.md
test('a legacy analysis project is not a production job until explicitly started', () => {
  const project = '/test/one-hypit-project'
  const draft = {
    kinds: { douyin: { form: 'video', way: 'clone' } },
    jobs: { 'douyin:clone': { project, studio: 'hypit', way: 'clone', at: '2026-11-17T04:24:45.000Z' } },
    remake: { douyin: { project, at: '2026-11-17T04:31:18.000Z' } },
  }
  assert.equal(jobOf(draft, 'douyin'), null)
  draft.jobs['douyin:clone'].production = true
  assert.equal(jobOf(draft, 'douyin').project, project)
  delete draft.jobs['douyin:clone'].production
  draft.jobs['douyin:clone'].at = '2026-11-17T04:40:00.000Z'
  assert.equal(jobOf(draft, 'douyin').project, project)
})
