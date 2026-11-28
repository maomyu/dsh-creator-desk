import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewSummary } from '../src/review-summary.js'

test('unmeasured and zero-play reviews never claim a winner', () => {
  assert.deepEqual(reviewSummary([{ views: null }, {}]), { views: null, measured: 0, leaders: [] })
  assert.deepEqual(reviewSummary([{ views: 0 }, { views: 0 }]), { views: 0, measured: 2, leaders: [] })
  assert.deepEqual(reviewSummary([{ views: 100 }, { views: null }]), { views: 100, measured: 1, leaders: [] })
})

test('review comparisons retain ties and rank only known play counts', () => {
  const a = { title: '甲', views: 10 }, b = { title: '乙', views: 100 }, c = { title: '丙', views: 100 }
  assert.deepEqual(reviewSummary([a, b, { views: null }]), { views: 110, measured: 2, leaders: [b] })
  assert.deepEqual(reviewSummary([a, b, c]), { views: 210, measured: 3, leaders: [b, c] })
})
