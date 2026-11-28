// npm run test:host supplies the official Cordis/DSH modules. Only use stores
// allocated by this test. The ordinary node suite has no host dependencies.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TYPERT } from '../src/typert.js'

test('the parent fiber owns the three studios and releases their API and tools', async t => {
  let Context
  try {
    ;({ Context } = await import('@deepseek-ai/cordis'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
    return t.skip('use npm run test:host to exercise DSH host lifecycle')
  }
  const home = await mkdtemp(join(tmpdir(), 'creator-studios-'))
  const oldHome = process.env.DSH_HOME, oldSkills = process.env.DSH_AGENTS_HOME
  process.env.DSH_HOME = home
  process.env.DSH_AGENTS_HOME = join(home, 'agents-home')
  t.after(async () => {
    for (const [key, value] of [['DSH_HOME', oldHome], ['DSH_AGENTS_HOME', oldSkills]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(home, { recursive: true, force: true })
  })

  const { attachStudios } = await import('../src/studios/hosts.js')
  const ctx = new Context(), tools = new Set(), routes = new Set(), providers = new Set()
  function registration(set, key) {
    assert.ok(!set.has(key))
    set.add(key)
    return () => set.delete(key)
  }
  for (const [name, service] of Object.entries({
    agents: { list: () => [] }, sessions: {}, agentDefaultModel: {}, llm: {},
    sessionPersistence: {}, sessionController: {}, workspaceRegistry: { list: () => [] }, sessionTitle: {},
    systemPrompt: { context: () => () => {}, section: () => () => {} },
    skills: { registerProvider: p => registration(providers, p) },
    tools: { register: tool => registration(tools, tool.name) },
    connection: { fetch: { register: route => registration(routes, route.path) } },
  })) ctx.provide(name, service)

  const fibers = []
  ctx.on('internal/plugin', child => { fibers.push(child) })
  const owner = ctx.plugin({ apply: scope => attachStudios(scope, { directory: join(home, 'editorial') }) })
  try {
    await owner
    await Promise.all(fibers.map(child => child.await()))
    assert.equal(globalThis.__dshImageWorkbenchHost?.version, 2)
    assert.equal(globalThis.__dshVideoWorkbenchHost?.version, 4)
    assert.equal(globalThis.__dshVoiceSeparationHost?.version, 1)
    for (const name of ['voice_narrate', 'voice_separate', 'voice_clone']) assert.ok(tools.has(name))
    assert.ok(ctx.get('imageWorkbench'))
    assert.ok(ctx.get('hypitWorkbench'))
    assert.ok(routes.size)
    assert.ok(providers.size)
    assert.deepEqual(TYPERT.invocations.map(r => r.service).sort(), ['creatorDesk', 'hypitWorkbench', 'imageWorkbench'])
  } finally {
    await owner.dispose()
  }
  for (const key of ['__dshImageWorkbenchHost', '__dshVideoWorkbenchHost', '__dshVoiceSeparationHost']) assert.equal(globalThis[key], undefined)
  for (const key of ['imageWorkbench', 'hypitWorkbench']) assert.equal(ctx.get(key), undefined)
  assert.equal(tools.size, 0)
  assert.equal(routes.size, 0)
  assert.equal(providers.size, 0)
})
