import assert from 'node:assert/strict'
import test from 'node:test'
import { DECK_ENTRY, PEERS, peerCheck, peerProblem, requirePeer } from '../src/peers.js'

const DIRECTIONS = [
  ['video', '__dshVideoWorkbenchHost', 4],
  ['radar', '__dshViralRadarHost', 3],
  ['image', '__dshImageWorkbenchHost', 2],
  ['voice', '__dshVoiceSeparationHost', 1],
]

for (const [kind, globalName, min] of DIRECTIONS) {
  test(`${kind}：不存在时给可读的一句话，带 DSH Deck 入口`, () => {
    const checked = peerCheck(kind, null)
    assert.equal(checked.ok, false)
    assert.equal(checked.code, PEERS[kind].missingCode)
    assert.match(checked.message, new RegExp(PEERS[kind].name))
    assert.match(checked.message, new RegExp(`最低 v${min}`))
    assert.ok(checked.message.includes(DECK_ENTRY), '句中要有去 DSH Deck 安装/更新的入口')
    assert.equal(peerProblem(kind, null), checked.message)
    assert.throws(() => requirePeer(kind, null), (error) => error.code === PEERS[kind].missingCode && error.message === checked.message)
  })

  test(`${kind}：版本过低时给可读的一句话，带 DSH Deck 入口和当前版本`, () => {
    const host = { version: min - 1 }
    const checked = peerCheck(kind, host)
    assert.equal(checked.ok, false)
    assert.equal(checked.code, PEERS[kind].oldCode)
    assert.match(checked.message, new RegExp(`v${min - 1}`))
    assert.match(checked.message, new RegExp(`最低 v${min}`))
    assert.ok(checked.message.includes(DECK_ENTRY))
    assert.throws(() => requirePeer(kind, host), (error) => error.code === PEERS[kind].oldCode)
  })

  test(`${kind}：没有数字版本号的旧接口按版本过低处理`, () => {
    const checked = peerCheck(kind, { version: String(min), generate() {} })
    assert.equal(checked.ok, false)
    assert.equal(checked.code, PEERS[kind].oldCode)
    assert.match(checked.message, /没有版本号/)
  })

  test(`${kind}：v${min} 和更高版本可用，requirePeer 返回宿主本身`, () => {
    const atMin = { version: min }
    const higher = { version: min + 3 }
    assert.equal(peerCheck(kind, atMin).ok, true)
    assert.equal(peerCheck(kind, higher).host, higher)
    assert.equal(peerProblem(kind, higher), '')
    assert.equal(requirePeer(kind, atMin), atMin)
  })
}

test('不传宿主时从契约里的 globalThis 名字读取', () => {
  const host = { version: 4 }
  globalThis.__dshVideoWorkbenchHost = host
  try {
    assert.equal(peerCheck('video').host, host)
    assert.equal(peerCheck('video').version, 4)
  } finally {
    delete globalThis.__dshVideoWorkbenchHost
  }
  assert.equal(peerCheck('video', null).code, 'NO_VIDEO_WORKBENCH')
})

test('四个方向的 globalThis 名字都没挂时，各按「不存在」处理', () => {
  for (const [kind, globalName] of DIRECTIONS) {
    const saved = globalThis[globalName]
    delete globalThis[globalName]
    try {
      const checked = peerCheck(kind)
      assert.equal(checked.ok, false, `${globalName} 没挂时应不可用`)
      assert.equal(checked.code, PEERS[kind].missingCode)
      assert.ok(checked.message.includes(DECK_ENTRY))
    } finally {
      if (saved !== undefined) globalThis[globalName] = saved
    }
  }
})

test('未知方向返回可读错误，不抛原始 TypeError', () => {
  const checked = peerCheck('nope', {})
  assert.equal(checked.ok, false)
  assert.equal(checked.code, 'UNKNOWN_PEER')
  assert.doesNotThrow(() => peerProblem('nope', {}))
})
