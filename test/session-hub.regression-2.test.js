import test from 'node:test'
import assert from 'node:assert/strict'
import { SessionHub } from '../src/session-hub.js'

// Regression: ISSUE-002 — uploaded reference images never reached the native conversation.
// Found by /qa on 2026-11-17
// Report: .gstack/qa-reports/qa-report-creator-desk-2026-11-17.md
test('the native prompt receives reference images and captions in their original order', async () => {
  const submitted = []
  const agent = { session: { id: 'real-study' }, ctx: { tools: { register() {} } } }
  const ctx = {
    agents: { list: () => [] },
    systemPrompt: { section: () => () => {} },
    effect: (fn) => fn(),
    on() {},
    sessionController: {
      resolveAgent: async () => ({ agent }),
      prompt: async (request) => submitted.push(request),
    },
  }
  const hub = new SessionHub(ctx, { name: 'desk', lookup: () => 'study', tools: () => [] })
  const image = (id) => ({ type: 'image', data: Buffer.from([id]), mediaType: 'image/webp' })
  await hub.prompt('real-study', '请看原图', {
    parts: [{ type: 'text', text: '封面' }, ...Array.from({ length: 19 }, (_, i) => image(i)), { type: 'text', text: '末页旁注' }],
  })
  assert.equal(submitted.length, 1)
  assert.equal(submitted[0].sessionId, 'real-study')
  assert.equal(submitted[0].mode, 'queue')
  assert.deepEqual(submitted[0].content, [
    { type: 'text', text: '请看原图' },
    { type: 'text', text: '封面' },
    ...Array.from({ length: 18 }, (_, i) => ({ type: 'image', mediaType: 'image/webp', data: Buffer.from([i]).toString('base64') })),
    { type: 'text', text: '末页旁注' },
  ])
})
