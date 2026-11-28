import test from 'node:test'
import assert from 'node:assert/strict'
import { putInComposer, waitForComposer } from '../src/native-input.js'

function composer(draft) {
  const binding = { ctx: {} }
  const requests = []
  let focused = false
  const resolver = {
    for: () => ({ state: { getSnapshot: () => ({ draft }) }, focus: () => { focused = true } }),
    requestDraftInitialization(received, request) {
      assert.equal(received, binding)
      requests.push(request)
      return 'applied'
    },
  }
  const ctx = { get: name => name === 'sessions' ? { binding: () => binding } : { input: resolver } }
  return { requests, get focused() { return focused }, fill: (prompt, options = {}) => putInComposer(ctx, '稿件会话', prompt, { isCurrent: () => true, ...options }) }
}

test('只在草稿逐字等于原预设时进行替换', () => {
  const preset = composer('开始写小红书')
  preset.fill('开始写', { replaceExact: '开始写小红书', append: true })
  assert.deepEqual(preset.requests, [{ prompt: '开始写', whenDraftExists: 'replace' }])
  const edited = composer('开始写小红书\n我的重点')
  edited.fill('开始写抖音', { replaceExact: '开始写小红书' })
  assert.deepEqual(edited.requests, [{ prompt: '开始写抖音', whenDraftExists: 'keep' }])
})

test('点成果对象只追加提示，重复点不改草稿，离开会话不写入', () => {
  const edited = composer('这段用我自己的文案')
  edited.fill('第 2 张：', { append: true })
  assert.deepEqual(edited.requests, [{ prompt: '第 2 张：', whenDraftExists: 'append' }])
  assert.equal(edited.focused, true)
  const inserted = composer('这段用我自己的文案\n第 2 张：')
  assert.equal(inserted.fill('第 2 张：', { append: true }), 'preserved')
  assert.equal(inserted.fill('第 3 张：', { isCurrent: () => false }), 'skipped')
  assert.deepEqual(inserted.requests, [])
})

/**
 * 回填收口：等输入框就绪再写、只写当前会话、写完光标在末尾并聚焦，
 * 连点两次不写重，清空走同一个函数。
 */
function liveComposer(draft = '') {
  let focused = 0
  const element = { draft, caret: draft.length, focus: () => { focused += 1 } }
  const requests = []
  const input = {
    state: { getSnapshot: () => ({ draft: element.draft, attachmentIds: [], phase: 'plain' }) },
    setDraft(text) {
      element.draft = String(text ?? '')
      element.caret = element.draft.length
    },
    focus: () => { focused += 1 },
  }
  const binding = { ctx: { input } }
  const resolver = {
    for: () => input,
    requestDraftInitialization(received, request) {
      requests.push(request)
      if (request.whenDraftExists === 'replace' || !element.draft) {
        input.setDraft(request.prompt || '')
        return 'applied'
      }
      if (request.whenDraftExists === 'append') {
        input.setDraft(element.draft + '\n\n' + request.prompt)
        return 'applied'
      }
      return 'preserved'
    },
  }
  const ctx = { get: (name) => name === 'sessions' ? { binding: () => binding } : { input: resolver } }
  return {
    ctx, element, requests,
    get focused() { return focused },
    fill: (prompt, options = {}) => putInComposer(ctx, '当前会话', prompt, { isCurrent: () => true, ...options }),
  }
}

test('回填写进当前会话，写完整段并在末尾、聚焦', () => {
  const host = liveComposer()
  assert.equal(host.fill('写这篇：周日去哪'), 'applied')
  assert.equal(host.element.draft, '写这篇：周日去哪')
  assert.equal(host.element.caret, '写这篇：周日去哪'.length, '光标在末尾')
  assert.equal(host.focused, 1, '写完输入框聚焦')
})

test('连点两次同一句不写重也不清空', () => {
  const host = liveComposer('我自己的想法')
  assert.equal(host.fill('第 2 张：', { append: true }), 'applied')
  const once = host.element.draft
  assert.equal(host.fill('第 2 张：', { append: true }), 'preserved')
  assert.equal(host.element.draft, once)
  assert.deepEqual(host.requests, [{ prompt: '第 2 张：', whenDraftExists: 'append' }])
})

test('按整段判断重复，不做容易误判的子串匹配', () => {
  const host = liveComposer('第 21 张：')
  assert.equal(host.fill('第 2 张：', { append: true }), 'applied')
  assert.equal(host.element.draft, '第 21 张：\n\n第 2 张：')
  const same = liveComposer('我的想法\n\n第 2 张：')
  assert.equal(same.fill('第 2 张：', { append: true }), 'preserved')
})

test('清空也走 putInComposer，不留下旧草稿', () => {
  const host = liveComposer('/dshdesk-look 暖色')
  assert.equal(host.fill('', { replace: true }), 'cleared')
  assert.equal(host.element.draft, '')
  assert.equal(host.element.caret, 0)
  assert.equal(host.focused, 1)
})

test('切到别的会话后，旧回填不再写进任何会话', () => {
  const host = liveComposer()
  assert.equal(host.fill('旧会话的话', { isCurrent: () => false }), 'skipped')
  assert.equal(host.element.draft, '')
  assert.deepEqual(host.requests, [])
  assert.equal(host.focused, 0)
})

test('会话输入框还没挂上时先等，就绪后再写；等不到就不写', async () => {
  const host = liveComposer()
  let ready = false
  const bindings = { binding: () => (ready ? { ctx: { input: host.ctx.get('conversation').input.for() } } : undefined) }
  const ctx = { get: (name) => name === 'sessions' ? bindings : host.ctx.get(name) }
  const pending = waitForComposer(ctx, '当前会话', { isCurrent: () => true, timeout: 500, interval: 5 })
  setTimeout(() => { ready = true }, 15)
  assert.ok(await pending, '等到会话绑定')
  assert.equal(putInComposer(ctx, '当前会话', '现在可以写了', { isCurrent: () => true }), 'applied')
  assert.equal(host.element.draft, '现在可以写了')

  ready = false
  assert.equal(await waitForComposer(ctx, '当前会话', { isCurrent: () => true, timeout: 20, interval: 5 }), null, '超时返回 null')
})

test('回填只往后接：空输入框直接放进去（不带头空行），已经写了字的保留原话', () => {
  const make = (existing) => {
    let draft = existing
    const input = { state: { getSnapshot: () => ({ draft }) }, setDraft: (v) => { draft = v; return true }, notify() {}, focus() {} }
    const ctx = { get: (name) => (name === 'sessions' ? { binding: () => ({ ctx: {} }) } : name === 'conversation' ? { input: { for: () => input } } : undefined) }
    return { ctx, read: () => draft }
  }
  const empty = make('')
  putInComposer(empty.ctx, 's1', '带第 3 条出选题', { append: true, isCurrent: () => true })
  assert.equal(empty.read(), '带第 3 条出选题', '空的就直接放，不带头空行')
  const typed = make('我想先改开头')
  putInComposer(typed.ctx, 's1', '带第 3 条出选题', { append: true, isCurrent: () => true })
  assert.equal(typed.read(), '我想先改开头\n\n带第 3 条出选题', '已经写了字的不能被顶掉')
})

test('a ready timer due before expiry survives an event loop stall across both deadlines', async () => {
  let ready=false
  const ctx={get:name=>name==='sessions'?{binding:()=>ready && {ctx:{}}}:{input:{for:()=>({})}}}
  const pending=waitForComposer(ctx,'s',{timeout:30,interval:2})
  setTimeout(()=>{ready=true},8)
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,55)
  assert.ok(await pending)
})
