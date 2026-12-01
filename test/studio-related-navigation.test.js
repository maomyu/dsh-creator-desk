import assert from 'node:assert/strict'
import test from 'node:test'
import { registerRelatedStudio, registerStudioOpener, relatedConversation, switchRelatedStudio } from '../src/studios/related-navigation.js'

test('a studio menu follows the exact chat and excludes archived or unrelated results', () => {
  const source = { kind: 'creator', id: 'draft-a', sessionId: 'chat-a' }
  const row = (sessionId, props = {}) => ({ source: { ...source, sessionId }, ...props })
  const rows = [row('chat-b'), row('chat-a', { archived: true }), row(null), row('chat-a')]
  assert.equal(relatedConversation(rows, source), rows[3])
  assert.equal(relatedConversation(rows.slice(0, 3), source), rows[2])
  assert.equal(relatedConversation(rows, { ...source, id: 'draft-b' }), undefined)
  assert.equal(relatedConversation([rows[0]], source), rows[0])
})

test('the original conversation survives an older studio record without a source session', async () => {
  const opened = [], fallback = id => opened.push(id)
  const off = registerRelatedStudio('voice', async source => { opened.push(source); return 'voice-s' })
  const source = { kind: 'creator', id: 'a', sessionId: 's' }
  try {
    await switchRelatedStudio('voice', source, fallback)
    await switchRelatedStudio('voice', { kind: 'creator', id: 'a' }, fallback, { panel: 'voice', sessionId: 'voice-s' })
    await switchRelatedStudio('voice', { kind: 'standalone' }, fallback)
    await switchRelatedStudio('voice', { kind: 'creator', id: 'b' }, fallback)
    assert.deepEqual(opened, [source, source, 'voice', { kind: 'creator', id: 'b', sessionId: undefined }])
  } finally { off() }
})

test('registered direct studio opener avoids Entry fallback when ready, and falls back otherwise', async () => {
  const events = []
  let ready = true
  const off = registerStudioOpener('voice-workbench', async () => {
    events.push('direct')
    return ready
  })
  try {
    await switchRelatedStudio('voice-workbench', { kind: 'standalone' }, id => events.push('fallback:' + id))
    assert.deepEqual(events, ['direct'])
    ready = false
    await switchRelatedStudio('voice-workbench', { kind: 'standalone' }, id => events.push('fallback:' + id))
    assert.deepEqual(events, ['direct', 'direct', 'fallback:voice-workbench'])
  } finally { off() }
})
