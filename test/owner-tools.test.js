import test from 'node:test'
import assert from 'node:assert/strict'
import { ownerToolFactory, OwnerTurns } from '../src/publish/owner.js'

test('全局工作台工具在所有者门槛之前不读取、修改或发布任何数据', async () => {
  const owners = new OwnerTurns(), agent = { session: { header: {} } }
  let calls = 0
  const define = ownerToolFactory(x => x, exec => owners.allows(exec?.agent))
  const tool = define({ name: 'desk_export', async execute() { calls++; return JSON.stringify({ saved: true }) } })
  const invoke = () => tool.execute({ confirmed: true }, { agent })
  assert.equal(JSON.parse(await invoke()).error.code, 'OWNER_REQUIRED')
  owners.note(agent, 1, [{ source: { kind: 'user', rpcId: 'im:external' } }])
  assert.equal(JSON.parse(await invoke()).error.code, 'OWNER_REQUIRED')
  assert.equal(calls, 0)
  owners.note(agent, 2, [{ source: { kind: 'user' } }])
  assert.equal(JSON.parse(await invoke()).saved, true)
  assert.equal(calls, 1)
  owners.note(agent, 3, [{ source: { kind: 'schedule' } }])
  assert.equal(JSON.parse(await invoke()).error.code, 'OWNER_REQUIRED')
  assert.equal(calls, 1)
})
