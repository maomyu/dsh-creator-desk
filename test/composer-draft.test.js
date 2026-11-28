/**
 * 未发送输入：写进草稿 → 切页/切会话 → 回来恢复；空草稿不发，不同稿件不串。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createComposerDrafts, createMemoryStorage, draftKey, readDraft, writeDraft,
} from '../src/composer-draft.js'

/**
 * A small stand-in for the native input: per-session state, a snapshot store, browser attachments,
 * and a submit() that the draft machinery must never call.
 */
function createHost() {
  const bindings = new Map()
  const owners = new Map()
  const files = new Map()
  const notices = []
  const submitted = []
  let current = ''
  let made = 0

  const resolver = {
    for: (actx) => actx.input,
    requestDraftInitialization(binding, request) {
      const snapshot = binding.ctx.input.state.getSnapshot()
      if (request.whenDraftExists === 'keep' && (snapshot.draft !== '' || snapshot.attachmentIds.length > 0)) return 'preserved'
      binding.ctx.input.setDraft(request.prompt || '')
      return 'applied'
    },
  }

  const conversation = {
    input: resolver,
    resolveDraftAttachments(ids) {
      return ids.map((id) => files.get(id)).filter(Boolean)
    },
    createDrafts(sessionId, list, uploadImages) {
      return list.map((file) => {
        made += 1
        const attachment = { id: `made-${made}`, kind: /^image\//.test(file.type) ? 'image' : 'file', file, uploadImages }
        files.set(attachment.id, attachment)
        return attachment
      })
    },
  }

  const sessions = {
    binding: (id) => bindings.get(id),
  }

  const ctx = {
    get(name) {
      if (name === 'sessions') return sessions
      if (name === 'conversation') return conversation
      return undefined
    },
  }

  function makeInput() {
    const state = { draft: '', attachmentIds: [], phase: 'plain' }
    const listeners = new Set()
    const publish = () => { for (const listener of [...listeners]) listener() }
    const input = {
      state: {
        getSnapshot: () => ({ ...state, attachmentIds: [...state.attachmentIds] }),
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
      setDraft(text) {
        state.draft = String(text ?? '')
        publish()
      },
      addAttachments(ids) {
        if (state.phase !== 'plain') return false
        state.attachmentIds.push(...ids)
        publish()
        return true
      },
      notify(level, text) { notices.push({ level, text }) },
      submit() {
        submitted.push(state.draft)
        state.draft = ''
        publish()
      },
      setPhase(phase) { state.phase = phase; publish() },
    }
    return input
  }

  function addSession(id, objectId = '') {
    const input = makeInput()
    bindings.set(id, { sessionId: id, ctx: { input }, session: { getSnapshot: () => ({ subagent: null }) } })
    if (objectId) owners.set(id, objectId)
    return input
  }

  /** The browser's draft attachments were released with a disposed session shell. */
  function releaseAttachment(id) { files.delete(id) }

  function addAttachment(sessionId, id, file) {
    files.set(id, { id, kind: /^image\//.test(file.type) ? 'image' : 'file', file })
    const binding = bindings.get(sessionId)
    binding.ctx.input.addAttachments([id])
    return id
  }

  function type(sessionId, text) { bindings.get(sessionId).ctx.input.setDraft(text) }
  function clear(sessionId) { bindings.get(sessionId).ctx.input.setDraft('') }
  function setPhase(sessionId, phase) { bindings.get(sessionId).ctx.input.setPhase(phase) }
  const snapshot = (sessionId) => bindings.get(sessionId).ctx.input.state.getSnapshot()

  /** A remount has no native state (the worst case: DSH's own draft copy did not come back). */
  function remount(sessionId) {
    const binding = bindings.get(sessionId)
    const input = makeInput()
    input.setPhase('plain')
    binding.ctx.input = input
    return input
  }

  return {
    ctx, owners, notices, submitted, resolver,
    addSession, addAttachment, releaseAttachment, type, clear, setPhase, snapshot, remount,
    get current() { return current },
    set current(value) { current = value },
  }
}

function setup() {
  const host = createHost()
  const storage = createMemoryStorage()
  const keeper = (nextHost = host, nextStorage = storage) => createComposerDrafts(nextHost.ctx, {
    storage: nextStorage,
    currentSession: () => nextHost.current,
    objectOf: (sessionId) => nextHost.owners.get(sessionId) || '',
  })
  return { host, storage, keeper }
}

test('打了字切到排期/复盘，回来还在；恢复不提交', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-a', 'draft-a')
  host.current = 's-a'
  model.watch('draft-a', 's-a')
  host.type('s-a', '这条的开头再短一点')

  model.flush() // 点顶栏「排期」之前的保存
  assert.equal(readDraft(storage, 'draft-a', 's-a').text, '这条的开头再短一点')
  host.remount('s-a') // 切页/重挂后原生输入框是空的
  host.current = 's-a'
  const result = model.restore('draft-a', 's-a')
  assert.deepEqual(result, { status: 'restored', text: 'applied', attachments: 0, missing: 0 })
  assert.equal(host.snapshot('s-a').draft, '这条的开头再短一点')
  assert.equal(host.submitted.length, 0)
})

test('切到以前的对话再回来：两段会话各恢复各的，切走前都存得下', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-old', 'draft-a')
  host.addSession('s-cur', 'draft-a')
  host.current = 's-old'
  model.watch('draft-a', 's-old')
  host.type('s-old', '旧会话里没发送的改法')

  // 切回当前的另一段对话（同一篇稿子）
  model.flush()
  host.current = 's-cur'
  model.restore('draft-a', 's-cur')
  model.watch('draft-a', 's-cur')
  host.type('s-cur', '当前会话里没发送的标题')
  model.flush()

  // 再切回旧的那段
  host.current = 's-old'
  host.remount('s-old')
  model.restore('draft-a', 's-old')
  host.remount('s-cur')
  model.restore('draft-a', 's-cur')
  assert.equal(host.snapshot('s-old').draft, '旧会话里没发送的改法')
  assert.equal(host.snapshot('s-cur').draft, '当前会话里没发送的标题')
  assert.equal(readDraft(storage, 'draft-a', 's-old').text, '旧会话里没发送的改法')
  assert.equal(host.submitted.length, 0)
})

test('不同稿件不串：对象 + 会话一起做键，同一个会话也不会混用', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-a', 'draft-a')
  host.addSession('s-b', 'draft-b')
  host.current = 's-a'
  model.watch('draft-a', 's-a')
  host.type('s-a', '稿子 A 的草稿')
  model.flush()

  host.current = 's-b'
  model.restore('draft-b', 's-b')
  assert.equal(host.snapshot('s-b').draft, '', 'B 不会读到 A 的草稿')
  model.watch('draft-b', 's-b')
  host.type('s-b', '稿子 B 的草稿')
  model.flush()

  assert.equal(readDraft(storage, 'draft-a', 's-a').text, '稿子 A 的草稿')
  assert.equal(readDraft(storage, 'draft-b', 's-b').text, '稿子 B 的草稿')

  // 切到 B 再切回 A：各回各的。
  host.remount('s-a')
  host.remount('s-b')
  host.current = 's-a'
  model.restore('draft-a', 's-a')
  host.current = 's-b'
  model.restore('draft-b', 's-b')
  assert.equal(host.snapshot('s-a').draft, '稿子 A 的草稿')
  assert.equal(host.snapshot('s-b').draft, '稿子 B 的草稿')

  assert.notEqual(draftKey('draft-a', 'shared'), draftKey('draft-b', 'shared'))
  writeDraft(storage, 'draft-a', 'shared', { text: 'A' })
  writeDraft(storage, 'draft-b', 'shared', { text: 'B' })
  assert.equal(readDraft(storage, 'draft-a', 'shared').text, 'A')
  assert.equal(readDraft(storage, 'draft-b', 'shared').text, 'B')
  assert.equal(host.submitted.length, 0)
})

test('空草稿不存也不恢复；发出去后不把已发送的字带回来', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-a', 'draft-a')
  host.current = 's-a'
  model.watch('draft-a', 's-a')
  host.type('s-a', '   ')
  model.flush()
  assert.equal(readDraft(storage, 'draft-a', 's-a'), null, '只有空白不存')

  host.remount('s-a')
  const onlyEmpty = model.restore('draft-a', 's-a')
  assert.deepEqual(onlyEmpty, { status: 'none', text: 'none', attachments: 0, missing: 0 })
  assert.equal(host.snapshot('s-a').draft, '')
  model.watch('draft-a', 's-a') // 回到会话时重新盯住新的输入壳

  host.type('s-a', '这条要发出去')
  model.flush()
  assert.equal(readDraft(storage, 'draft-a', 's-a').text, '这条要发出去')

  // 提交中先撤掉：发出去的字不能被下一次回来带回；发送失败/取消时草稿还在，
  // 回到 plain 后重新记下，发送成功（原生清空）后草稿也跟着清掉。
  host.setPhase('s-a', 'sending')
  assert.equal(model.save('draft-a', 's-a'), 'busy')
  assert.equal(readDraft(storage, 'draft-a', 's-a'), null, '发送中不把要发出去的字留着')
  host.setPhase('s-a', 'plain')
  assert.equal(readDraft(storage, 'draft-a', 's-a').text, '这条要发出去', '发送失败时草稿还在')
  host.clear('s-a')
  assert.equal(readDraft(storage, 'draft-a', 's-a'), null, '发送后不再恢复')

  host.remount('s-a')
  model.restore('draft-a', 's-a')
  assert.equal(host.snapshot('s-a').draft, '')
  assert.equal(host.submitted.length, 0, '恢复路径从不提交')
})

test('原生输入框已经有字时保持原样，不覆盖正在写的草稿', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-a', 'draft-a')
  model.watch('draft-a', 's-a')
  host.type('s-a', '保存在插件里的旧草稿')
  model.flush()

  host.remount('s-a')
  host.type('s-a', 'DSH 自己恢复的新文字')
  assert.equal(model.restore('draft-a', 's-a').text, 'kept')
  assert.equal(host.snapshot('s-a').draft, 'DSH 自己恢复的新文字', '不覆盖原生恢复的文字')
  assert.equal(readDraft(storage, 'draft-a', 's-a').text, 'DSH 自己恢复的新文字', '记录跟着当前输入走，旧文字不会再冒出来')
})

test('刷新后原生没恢复（空）时，插件这份仍能补回', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-a', 'draft-a')
  model.watch('draft-a', 's-a')
  host.type('s-a', '保存在插件里的旧草稿')
  model.flush()

  host.remount('s-a')
  assert.equal(model.restore('draft-a', 's-a').text, 'applied')
  assert.equal(host.snapshot('s-a').draft, '保存在插件里的旧草稿')
  assert.equal(readDraft(storage, 'draft-a', 's-a').text, '保存在插件里的旧草稿')
})

test('附件：只存元信息；同一页面里释放了还能用原 File 挂回，不用重新拖', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-a', 'draft-a')
  host.current = 's-a'
  model.watch('draft-a', 's-a')
  host.type('s-a', '封面字再大一点')
  host.addAttachment('s-a', 'a1', { name: '封面.png', type: 'image/png', size: 2048 })
  model.flush()

  const saved = readDraft(storage, 'draft-a', 's-a')
  assert.deepEqual(saved.attachments, [{ id: 'a1', name: '封面.png', kind: 'image', type: 'image/png', size: 2048 }])
  assert.equal('file' in saved.attachments[0], false, 'File 不写进存储')

  // 会话壳被释放：浏览器那边不再有 a1，但这个页面仍拿着 File。
  host.releaseAttachment('a1')
  host.remount('s-a')
  const result = model.restore('draft-a', 's-a')
  assert.equal(result.text, 'applied')
  assert.equal(result.attachments, 1)
  assert.equal(result.missing, 0)
  assert.equal(host.snapshot('s-a').attachmentIds.length, 1)
  assert.notEqual(host.snapshot('s-a').attachmentIds[0], 'a1', '用原来的 File 重新挂了一个附件')
  assert.equal(host.notices.length, 0)
  assert.equal(host.submitted.length, 0)
})

test('刷新重启后 File 已经不在：文字恢复，附件只留元信息并提示重新拖入一次', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-a', 'draft-a')
  model.watch('draft-a', 's-a')
  host.type('s-a', '配图说明也改一下')
  host.addAttachment('s-a', 'a1', { name: '配图.jpg', type: 'image/jpeg', size: 4096 })
  model.flush()

  // 重新加载页面：新的 keeper 没有内存里的 File，浏览器的草稿附件也没了。
  host.releaseAttachment('a1')
  host.remount('s-a')
  const reloaded = keeper()
  const result = reloaded.restore('draft-a', 's-a')
  assert.equal(result.text, 'applied')
  assert.equal(result.attachments, 0)
  assert.equal(result.missing, 1)
  assert.equal(host.snapshot('s-a').draft, '配图说明也改一下')
  assert.match(host.notices[0].text, /1 个未发送的附件没能带回来（配图\.jpg）/)
  assert.equal(host.notices.length, 1)

  // 元信息不会再次提醒，也不会把附件条目一直留着。
  host.remount('s-a')
  const again = reloaded.restore('draft-a', 's-a')
  assert.equal(again.text, 'applied')
  assert.equal(again.missing, 0)
  assert.equal(host.notices.length, 1)
  assert.deepEqual(readDraft(storage, 'draft-a', 's-a').attachments, [])
})

test('附件还在浏览器里时不重复挂；原生已有附件也不动', () => {
  const { host, storage, keeper } = setup()
  const model = keeper()
  host.addSession('s-a', 'draft-a')
  model.watch('draft-a', 's-a')
  host.addAttachment('s-a', 'a1', { name: '封面.png', type: 'image/png', size: 1 })
  model.flush()
  assert.equal(readDraft(storage, 'draft-a', 's-a').attachments.length, 1)

  const result = model.restore('draft-a', 's-a')
  assert.equal(result.attachments, 1, 'a1 本来就在输入框里')
  assert.equal(host.snapshot('s-a').attachmentIds.filter((id) => id === 'a1').length, 1, '不重复添加')
  assert.equal(host.notices.length, 0)
})

test('pagehide 只存工作台自己的会话，普通对话不落草稿；自己的会话按会话键兜底', () => {
  const { host, storage } = setup()
  host.addSession('plain')
  host.current = 'plain'
  host.type('plain', '普通 DSH 对话里打的字')
  const outsider = createComposerDrafts(host.ctx, {
    storage,
    currentSession: () => host.current,
    objectOf: () => '',
    ownsSession: () => false,
  })
  assert.equal(outsider.flush(), 'skipped')
  assert.equal(readDraft(storage, '', 'plain'), null)

  // 工作台自己的会话，对象还没认出来：先按会话存，不丢。
  const insider = createComposerDrafts(host.ctx, {
    storage,
    currentSession: () => host.current,
    objectOf: () => '',
    ownsSession: () => true,
  })
  assert.equal(insider.flush(), 'saved')
  assert.equal(readDraft(storage, '', 'plain').text, '普通 DSH 对话里打的字')
})

test('对象还没认出来的会话：先按会话存，认出来后能按对象读回并迁移', () => {
  const { host, storage } = setup()
  host.addSession('s-a', '')
  host.current = 's-a'
  const model = createComposerDrafts(host.ctx, {
    storage,
    currentSession: () => host.current,
    objectOf: () => '',
  })
  model.watch('', 's-a')
  host.type('s-a', '先存下来的草稿')
  model.flush()
  assert.equal(readDraft(storage, '', 's-a').text, '先存下来的草稿')

  host.remount('s-a')
  const named = createComposerDrafts(host.ctx, {
    storage,
    currentSession: () => host.current,
    objectOf: () => 'draft-a',
  })
  assert.equal(named.restore('draft-a', 's-a').text, 'applied')
  assert.equal(host.snapshot('s-a').draft, '先存下来的草稿')
  assert.equal(readDraft(storage, 'draft-a', 's-a').text, '先存下来的草稿')
  assert.equal(readDraft(storage, '', 's-a'), null, '迁移后清掉旧的会话键')
})

test('存储不可用也不抛错；没有 setDraft 时退回 DSH 的草稿初始化接口', () => {
  const host = createHost()
  const broken = {
    getItem: () => null,
    setItem: () => { throw new Error('quota exceeded') },
    removeItem: () => {},
  }
  const model = createComposerDrafts(host.ctx, { storage: broken, currentSession: () => 's-a' })
  host.addSession('s-a', 'draft-a')
  host.type('s-a', '写不进去也不该炸')
  assert.equal(model.save('draft-a', 's-a'), 'failed')
  assert.equal(model.restore('draft-a', 's-a').status, 'none')

  // 一个没有 setDraft 的旧版本：恢复走 resolver.requestDraftInitialization。
  const memory = createMemoryStorage()
  const oldHost = createHost()
  oldHost.addSession('s-a', 'draft-a')
  const binding = oldHost.ctx.get('sessions').binding('s-a')
  delete binding.ctx.input.setDraft
  const requests = []
  oldHost.resolver.requestDraftInitialization = (received, request) => {
    requests.push(request)
    binding.ctx.input.state.getSnapshot = () => ({ draft: '', attachmentIds: [], phase: 'plain' })
    return 'applied'
  }
  writeDraft(memory, 'draft-a', 's-a', { text: '接口恢复' })
  const fallback = createComposerDrafts(oldHost.ctx, { storage: memory })
  assert.equal(fallback.restore('draft-a', 's-a').text, 'applied')
  assert.deepEqual(requests, [{ prompt: '接口恢复', whenDraftExists: 'keep' }])
})
