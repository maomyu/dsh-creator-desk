import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { setImmediate as settle } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import React from 'react'
import renderer from 'react-test-renderer'
import { nativeRequest as voiceRequest, VoiceObjects } from '../src/studios/voice/src/native-voice.js'
import { studioSessionOwnership } from '../src/studios/session-ownership.js'

function store(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { value = next; for (const listener of listeners) listener() },
  }
}

function savedObjects() {
  const objects = { sessions: {}, hub: { knownWorkspaceId: async () => 'studio' } }
  objects.ready = Promise.resolve().then(() => { objects.sessions = { saved: { privateWorkspace: 'older-studio' } } })
  return objects
}
test('prefer last active session, then latest nonblank session including past work, using native titles', async () => {
  const bindings = Object.fromEntries(['blank', 'past', 'archived'].map(id => [id, { id:'home', kind:'home', title:'工作台' }]))
  bindings.past.past = 1
  const history = studioSessionOwnership({ read: async () => ({bindings, archived:['archived']}), notify() {},
    sessions: store({byId: { blank:{updatedAt:30,blank:true}, past:{updatedAt:20,displayTitle:'修改配音'}, archived:{updatedAt:40} }}) })
  await history.load()
  assert.equal(history.resumeRow('archived').sessionId, 'past')
  assert.equal(history.resumeRow('').title, '修改配音')
  assert.equal(history.resumeRow('blank').sessionId, 'blank')
})
test('legacy accompaniment preview checks only its own receipt once and leaves other sessions untouched', async () => {
  const objects = Object.create(VoiceObjects.prototype), read = []
  objects.sessions = { saved:{id:'home',kind:'home'} }
  objects.catalog = async () => []
  objects.readEvents = async id => {
    read.push(id)
    return [{ type:'tool/ptc-dispatch', data:{ name:'voice_separate', arguments:'{"op":"start"}',
      content:[{type:'text',text:'{"ok":true,"id":"sep-01234567"}'}] } }]
  }
  objects.library = { legacySeparations: async () => ['sep-01234567','sep-abcd0123'],
    separations: async ({legacyIds}) => [...legacyIds || []].map(id => ({ id })) }
  for (let i = 0; i < 2; i++) {
    const result = await objects.result('home','saved')
    assert.deepEqual(result.separations, [{id:'sep-01234567'}])
  }
  assert.deepEqual(read,['saved'])
  objects.library.legacySeparations = async () => []
  await objects.result('home','saved')
  assert.deepEqual(read,['saved'])
  let revision = 1
  const confirmed = objects.readEvents
  objects.ctx = { sessionPersistence: { stat: async () => ({revision}) } }
  objects.library.legacySeparations = async () => ['sep-01234567']
  objects.readEvents = async () => []
  assert.deepEqual((await objects.result('home','saved')).separations, [])
  revision++
  objects.readEvents = async () => { throw Error('temporary read failure') }
  assert.deepEqual((await objects.result('home','saved')).separations, [])
  objects.readEvents = confirmed
  assert.deepEqual((await objects.result('home','saved')).separations, [{id:'sep-01234567'}])
})
test('voice ownership resolves persisted IDs without opening journals or listing projects', async () => {
  assert.deepEqual(await voiceRequest(savedObjects(), { op: 'ownership' }), { ids: ['studio'], sessionIds: ['saved'], bindings: { saved: { privateWorkspace: 'older-studio' } }, archived: [] })
})
test('video ownership includes historical private workspaces without indexing their projects', async t => {
  let videoRequest
  try { ({ nativeRequest: videoRequest } = await import('../src/studios/video/src/native-video.js')) }
  catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('@deepseek-ai/dsh-tools')) return t.skip('use npm run test:host with DSH peers')
    throw error
  }
  assert.deepEqual(await videoRequest({ native: savedObjects() }, { op: 'native-private-workspaces' }), {
    ids: ['studio', 'older-studio'], sessionIds: ['saved'], bindings: { saved: { privateWorkspace: 'older-studio' } }, archived: [],
  })
})

for (const [studio, panel, ownOp, listOp] of [
  ['voice', 'voice-workbench', 'ownership', 'index'], ['video', 'hypit-workbench', 'native-private-workspaces', 'native-index'],
]) {
  test(studio + ' opens a saved native conversation without loading its directory or requesting switch', async t => {
    const bundled = await build({ entryPoints: [fileURLToPath(new URL('../src/studios/' + studio + '/src/client.jsx', import.meta.url))],
      bundle: true, platform: 'node', format: 'cjs', external: ['react', 'react-dom'], loader: { '.css': 'text' }, write: false, logLevel: 'silent' })
    const mod = { exports: {} }
    new Function('module', 'exports', 'require', bundled.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
    const mounted = store('ordinary'), panelInfo = store({ activePanelId: null }), effects = [], calls = []
    const known = new Set(['saved']), navigated = []
    let pending, entry, paused
    const invoke = async ({ op }) => {
      calls.push(op)
      if (op === paused) await pending.promise
      if (op === ownOp) return { ids: ['studio-workspace'], sessionIds: [...known], bindings: Object.fromEntries([...known].map(id => [id, { id: 'home', kind: 'home' }])) }
      if (op === 'switch' || op === 'native-switch') return { sessionId: 'saved' }
      assert.equal(op, listOp)
      return { sessions: Object.fromEntries([...known].map(id => [id, { id: 'home' }])), objects: [], conversations: [{ id: 'home', sessionId: 'saved' }] }
    }
    const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
    Object.defineProperty(globalThis, 'document', { configurable: true, value: {
      baseURI: 'http://localhost/', head: { append() {} }, createElement: () => ({ remove() {} }), hidden: false,
    } })
    t.after(() => { if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument); else delete globalThis.document })
    const savedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => key.includes('last-conversation') ? 'saved' : null, setItem() {} } })
    t.after(() => { if (savedStorage) Object.defineProperty(globalThis, 'localStorage', savedStorage); else delete globalThis.localStorage })
    t.mock.method(globalThis, 'fetch', async (_url, options) => ({ json: async () => ({ ok: true, value: await invoke(JSON.parse(options.body)) }) }))
    const ticks = []
    t.mock.method(globalThis, 'setInterval', fn => { ticks.push(fn); return 1 })
    t.mock.method(globalThis, 'clearInterval', () => {})
    const ctx = { remote: new Proxy({}, { get: () => ({ request: async input => ({ ok: true, value: await invoke(input) }) }) }),
      sidebarRight: { mounted }, slots: { inject(_key, register) { register() }, register(slot, Component) { if (slot.key === panel) entry = Component } },
      sessions: { list: store({ byId: {} }) }, workspaces: { list: store({ items: [] }) }, layout: { panelInfo },
      uiWorkspace: { openSession(id) { navigated.push(id); mounted.set(id) } },
      effect(start) { effects.push(start()) },
    }
    t.after(() => { for (const stop of effects.reverse()) stop?.() })
    await mod.exports.apply(ctx)
    await settle()
    assert.deepEqual(calls, [ownOp])
    ticks.forEach(fn => fn()); await settle()
    assert.deepEqual(calls, [ownOp])
    panelInfo.set({ activePanelId: 'other-plugin' }); mounted.set('saved')
    ticks.forEach(fn => fn()); await settle()
    assert(!calls.includes(listOp))
    panelInfo.set({ activePanelId: null }); await settle()
    assert(!calls.includes(listOp))
    mounted.set('ordinary'); await settle()
    ticks.forEach(fn => fn()); await settle()
    assert(!calls.includes(listOp))
    known.add('from-another-window')
    mounted.set('from-another-window'); await settle()
    assert(!calls.includes(listOp))
    panelInfo.set({ activePanelId: panel }); ticks.forEach(fn => fn()); await settle()
    assert(!calls.includes(listOp))
    let opened
    await renderer.act(async () => { opened = renderer.create(React.createElement(entry)); await settle() })
    assert.deepEqual(navigated, ['saved'])
    assert(!calls.includes(listOp))
    assert(!calls.includes(studio === 'voice' ? 'switch' : 'native-switch'))
    await renderer.act(async () => opened.unmount())
    for (const op of [ownOp]) {
      calls.length = 0
      paused = op
      pending = Promise.withResolvers()
      panelInfo.set({ activePanelId: panel })
      let tree
      await renderer.act(async () => { tree = renderer.create(React.createElement(entry)); await settle() })
      assert(calls.includes(op))
      await renderer.act(async () => { panelInfo.set({ activePanelId: 'media-desk' }); tree.unmount() })
      pending.resolve()
      await settle()
      assert.deepEqual(navigated, ['saved'], 'a stale ' + op + ' response must not reopen the studio')
    }
  })
}
