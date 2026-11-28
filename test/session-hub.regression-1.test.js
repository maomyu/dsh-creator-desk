import test from 'node:test'
import assert from 'node:assert/strict'
import { SessionHub } from '../src/session-hub.js'

// Regression: ISSUE-001 — a retained session lost its writing tools on hot reload.
// Found by /qa on 2026-11-17
// Report: .gstack/qa-reports/qa-report-creator-desk-2026-11-17.md
test('a retained draft session receives its tools after persisted ownership loads', async () => {
  const registered = []
  let loadingFinished
  let owner = ''
  const ready = new Promise((resolve) => { loadingFinished = resolve })
  const agent = {
    session: { id: 'retained-conversation' },
    ctx: { tools: { register(tool) { registered.push(tool.name) } } },
  }
  const ordinaryAgent = {
    session: { id: 'ordinary-conversation' },
    ctx: { tools: { register() { assert.fail('ordinary conversations must not get draft tools') } } },
  }
  const events = new Map()
  const ctx = {
    agents: { list: () => [agent, ordinaryAgent] },
    systemPrompt: { section: () => () => {} },
    effect: (effect) => effect(),
    on: (event, handler) => events.set(event, handler),
  }
  new SessionHub(ctx, {
    name: 'creator desk',
    ready,
    lookup: (id) => id === agent.session.id ? owner : '',
    tools: () => [{ name: 'desk_write' }, { name: 'desk_ask_upload' }],
  })
  assert.deepEqual(registered, [])
  owner = 'original-draft'
  loadingFinished()
  await events.get('agent/created')({ agent })
  assert.deepEqual(registered, ['desk_write', 'desk_ask_upload'])
})
