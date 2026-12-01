import assert from 'node:assert/strict'
import test from 'node:test'
import { DECK_ENTRY, HOSTS, checkHost, optionalHost, requireHost } from '../src/hosts.js'

// 每个方向两条：对方不存在、版本过低。错误信息要说清缺哪个插件、版本要多少、去哪里装/更新。
for (const [kind, spec] of Object.entries(HOSTS)) {
  test(`${spec.name}：对方不存在时抛出可读错误，写明插件名和最低版本`, () => {
    assert.throws(
      () => requireHost(() => undefined, spec.global, spec.min, spec.name),
      (error) => {
        assert.match(error.message, new RegExp(spec.name), '要写明缺哪个插件')
        assert.match(error.message, new RegExp(`最低 v${spec.min}`), '要写明最低版本')
        assert.ok(error.message.includes(DECK_ENTRY), '要给出安装/更新入口')
        assert.equal(error.code, spec.missingCode)
        return true
      },
    )
  })

  test(`${spec.name}：版本过低时抛出可读错误，写明插件名和当前版本`, () => {
    assert.throws(
      () => requireHost({ version: spec.min - 1 }, spec.global, spec.min, spec.name),
      (error) => {
        assert.match(error.message, new RegExp(spec.name), '要写明是哪个插件太旧')
        assert.match(error.message, new RegExp(`v${spec.min - 1}`), '要写明当前版本')
        assert.match(error.message, new RegExp(`最低 v${spec.min}`), '要写明最低版本')
        assert.ok(error.message.includes(DECK_ENTRY), '要给出安装/更新入口')
        assert.equal(error.code, spec.oldCode)
        return true
      },
    )
  })

  test(`${spec.name}：没有 version 的旧接口按版本过低处理`, () => {
    const checked = checkHost({ generate() {} }, spec.global, spec.min, spec.name)
    assert.equal(checked.ok, false)
    assert.equal(checked.code, spec.oldCode)
    assert.match(checked.message, /没有版本号/u)
    assert.match(checked.message, new RegExp(spec.name))
    assert.throws(() => requireHost({}, spec.global, spec.min, spec.name), { code: spec.oldCode })
  })

  test(`${spec.name}：达到最低版本时返回宿主本身`, () => {
    const host = { version: spec.min }
    const higher = { version: spec.min + 2 }
    assert.equal(requireHost(host, spec.global, spec.min, spec.name), host)
    assert.equal(requireHost(higher, spec.global, spec.min, spec.name), higher)
    assert.equal(requireHost(() => host, spec.global, spec.min, spec.name), host)
    assert.deepEqual(checkHost(host, spec.global, spec.min, spec.name), { ok: true, host, version: spec.min })
  })
}

test('optionalHost 不抛：缺失或过旧时 host 为 null，问题写成人话', () => {
  const saved = globalThis.__dshVideoWorkbenchHost
  try {
    delete globalThis.__dshVideoWorkbenchHost
    const missing = optionalHost('video')
    assert.equal(missing.host, null)
    assert.match(missing.problem, /视频工作台/u)
    globalThis.__dshVideoWorkbenchHost = { version: 2 }
    const old = optionalHost('video')
    assert.equal(old.host, null)
    assert.match(old.problem, /视频工作台/u)
    assert.match(old.problem, /v2/u)
    assert.match(old.problem, /最低 v5/u)
  } finally {
    if (saved === undefined) delete globalThis.__dshVideoWorkbenchHost
    else globalThis.__dshVideoWorkbenchHost = saved
  }
})

test('不认识的依赖给可读错误，不是 TypeError', () => {
  assert.doesNotThrow(() => optionalHost('nope'))
  assert.match(optionalHost('nope').problem, /nope/u)
  assert.throws(() => requireHost(null, '__dshNoSuchHost', 1, '某个台'), (error) => error.code === 'HOST_MISSING')
})
