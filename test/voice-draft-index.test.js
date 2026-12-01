import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { nativeRequest, VoiceObjects } from '../src/studios/voice/src/native-voice.js'
import { createVoiceTools } from '../src/studios/voice/src/voice-tools.js'

test('draft routing recovers exact legacy narration and separation bindings using metadata alone', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'voice-draft-index-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const old = {
    voiceA: { id: 'project:p1', kind: 'project', title: '旁白' },
    voiceB: { id: 'project:p2', kind: 'project', title: '旁白' },
    moved: { id: 'project:p1', kind: 'project', source: { kind: 'dsh', id: 'other' } },
    separated: { id: 'separation:strip', kind: 'separation' },
    free: { id: 'home', kind: 'home', title: '旁白' },
  }
  await writeFile(join(directory, 'native-sessions.json'), JSON.stringify(old))
  await writeFile(join(directory, 'clone.json'), JSON.stringify({
    narrations: [{ projectId: 'p1', draftId: 'a', originSession: 'creatorA' }, { projectId: 'p2', draftId: 'b' }],
    separations: [
      { id: 'strip', reference: { draftId: 'a' } },
      { id: 'other', reference: { draftId: 'b' } },
      { id: 'instrumental', reference: { draftId: 'a' }, originSession: 'creatorA', provenance: { kind: 'dsh', id: 'creatorSpace' } },
      { id: 'unrelated', reference: { draftId: 'a' }, originSession: 'unknown', provenance: { kind: 'dsh', id: 'elsewhere', title: '自媒体工作台' } },
    ],
  }))
  const engine = { snapshot() { assert.fail('navigation read the media catalog') } }
  const desk = () => ({ bound: exec => exec.agent.session.id === 'creatorA' ? 'a' : '' })
  const { library } = createVoiceTools({ directory, engine, defineTool: tool => tool, desk })
  const ctx = { on() {}, effect() {}, workspaceRegistry: { archivedSessionIds: ['separated'], resolveByPath: async () => ({ id: 'voiceSpace' }) } }
  const objects = new VoiceObjects(ctx, { directory, engine, library })
  library.sampleObjects = () => assert.fail('scanned unrelated audio')
  objects.recoverSeparationSources = () => assert.fail('scanned unrelated journals')
  const { bindings } = await nativeRequest(objects, { op: 'ownership' })
  assert.equal(bindings.voiceA.source.id, 'a')
  assert.equal(bindings.voiceB.source.id, 'b')
  assert.deepEqual(bindings.moved.source, old.moved.source)
  assert.equal(bindings.free.source, undefined)
  assert.deepEqual(objects.sessions, old)
  const index = await nativeRequest(objects, { op: 'index', conversationsOnly: true, draftId: 'a' })
  assert.deepEqual(Object.keys(index.sessions).sort(), ['separated', 'voiceA'])
  assert.deepEqual(index.conversations.map(row => row.sessionId).sort(), ['result:separation:instrumental', 'separated', 'voiceA'])
  assert.equal(index.sessions.separated.archived, true)
  assert.equal(index.workspaceId, 'voiceSpace')
})

test('unreadable audio task metadata preserves native ownership without guessing draft links', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'voice-draft-index-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const saved = { known: { id: 'home', kind: 'home', title: '声音' } }
  await writeFile(join(directory, 'native-sessions.json'), JSON.stringify(saved))
  await writeFile(join(directory, 'clone.json'), '{')
  const { library } = createVoiceTools({ directory, engine: {}, defineTool: tool => tool })
  const ctx = { on() {}, effect() {}, workspaceRegistry: { archivedSessionIds: [], resolveByPath: async () => ({ id: 'voiceSpace' }) } }
  const objects = new VoiceObjects(ctx, { directory, engine: {}, library })
  assert.deepEqual((await nativeRequest(objects, { op: 'ownership' })).bindings, saved)
  await assert.rejects(nativeRequest(objects, { op: 'index', draftId: 'a', conversationsOnly: true }), { code: 'RECORD_CORRUPT' })
})

test('legacy separation source scan persists scanned marker across restarts without blocking index', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'voice-legacy-scan-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'native-sessions.json'), JSON.stringify({}))
  await writeFile(join(directory, 'clone.json'), JSON.stringify({
    narrations: [],
    separations: [{ id: 'sep-01234567', status: 'done', source: '/tmp/a.mp4' }],
  }))
  const engine = { snapshot: async () => ({ projects: [], voices: [] }) }
  const makeObjects = (reads) => {
    const { library } = createVoiceTools({ directory, engine, defineTool: tool => tool, watchMs: 0 })
    const ctx = {
      on() {}, effect() {},
      workspaceRegistry: {
        archivedSessionIds: [],
        resolveByPath: async () => ({ id: 'voiceSpace' }),
        list: () => [{ id: 'ws-other', title: 'Other', sessionIds: ['s1'] }],
      },
      sessionPersistence: {
        open: async (sid) => ({ read: async () => { reads.push(sid); return { events: [] } }, close: async () => {} }),
      },
    }
    return { objects: new VoiceObjects(ctx, { directory, engine, library }), library }
  }
  const firstReads = []
  const first = makeObjects(firstReads)
  await first.objects.recoverSeparationSources()
  assert.deepEqual(firstReads, ['s1'])
  // legacySeparations still includes unowned rows for per-session receipt matching
  assert.deepEqual(await first.library.legacySeparations(), ['sep-01234567'])
  // unscannedLegacySeparations is now empty
  assert.deepEqual(await first.library.unscannedLegacySeparations(), [])

  // Simulating a restart with a fresh CloneBook + VoiceObjects: must not re-scan s1
  const secondReads = []
  const second = makeObjects(secondReads)
  await nativeRequest(second.objects, { op: 'index', conversationsOnly: true })
  assert.deepEqual(secondReads, [])
})
