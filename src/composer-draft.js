/**
 * 未发送输入：按「稿件/对象 + 会话」留一份草稿，切页/切会话回来时放回输入框。
 *
 * DSH 原生输入框自己按会话保存文字（localStorage 的 dsh.conversation.<sessionId>），
 * 但它的附件 attachmentIds 只是浏览器里的临时 id，File 不能序列化；会话输入壳被释放后
 * 附件也会被回收。这里再留一份按对象 + 会话的副本：
 * - 文字：原生输入框为空时才写回，里面有字就绝不动；不提交。
 * - 附件：只存名字、类型、大小。同一个页面生命周期里还拿着 File 时，释放过的那几个
 *   附件用原来的 File 重新挂回；刷新/重启后 File 已经不在，只提示重新拖入。
 * - 空草稿不存、不恢复。
 */

const PREFIX = 'dsh-creator-desk:unsent:'
const FORMAT = 1

/** Where one object's unsent input lives. The object keeps two drafts apart even if a host reuses a session. */
export function draftKey(objectId, sessionId) {
  const object = objectId ? encodeURIComponent(String(objectId)) : '_session'
  return `${PREFIX}${object}:${encodeURIComponent(String(sessionId || ''))}`
}

/** A usable store when localStorage is missing or refuses writes (private mode, quota, sandbox). */
export function createMemoryStorage(initial) {
  const values = new Map(Object.entries(initial || {}))
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)) },
    removeItem: (key) => { values.delete(key) },
    get size() { return values.size },
  }
}

let fallback
function fallbackStorage() {
  if (!fallback) fallback = createMemoryStorage()
  return fallback
}

/** localStorage when it really works; otherwise a page-lifetime Map. */
export function defaultStorage() {
  try {
    const storage = globalThis.localStorage
    if (!storage) return fallbackStorage()
    const probe = `${PREFIX}probe`
    storage.setItem(probe, '1')
    storage.removeItem(probe)
    return storage
  } catch {
    return fallbackStorage()
  }
}

function normalizeAttachment(value) {
  if (!value || typeof value !== 'object') return null
  const id = typeof value.id === 'string' ? value.id : ''
  const name = typeof value.name === 'string' ? value.name : ''
  if (!id && !name) return null
  return {
    id,
    name,
    kind: value.kind === 'file' ? 'file' : 'image',
    type: typeof value.type === 'string' ? value.type : '',
    size: Number.isFinite(value.size) ? value.size : 0,
  }
}

/** The saved copy for one object + session, or null. Empty drafts are never handed back. */
export function readDraft(storage, objectId, sessionId) {
  try {
    const raw = storage?.getItem?.(draftKey(objectId, sessionId))
    if (!raw) return null
    const saved = JSON.parse(raw)
    if (!saved || typeof saved !== 'object') return null
    const text = typeof saved.text === 'string' ? saved.text : ''
    const attachments = Array.isArray(saved.attachments)
      ? saved.attachments.map(normalizeAttachment).filter(Boolean)
      : []
    if (text.trim() === '' && attachments.length === 0) return null
    return { text, attachments, at: Number.isFinite(saved.at) ? saved.at : 0 }
  } catch {
    return null
  }
}

/**
 * Save one draft. An empty draft removes the saved copy instead of recording emptiness.
 * @returns whether the store accepted the write (false also for an empty draft that was removed).
 */
export function writeDraft(storage, objectId, sessionId, draft, { now = Date.now } = {}) {
  const key = draftKey(objectId, sessionId)
  try {
    const text = typeof draft?.text === 'string' ? draft.text : ''
    const attachments = Array.isArray(draft?.attachments)
      ? draft.attachments.map(normalizeAttachment).filter(Boolean)
      : []
    if (text.trim() === '' && attachments.length === 0) {
      storage?.removeItem?.(key)
      return false
    }
    storage?.setItem?.(key, JSON.stringify({ format: FORMAT, text, attachments, at: now() }))
    return true
  } catch {
    return false
  }
}

export function clearDraft(storage, objectId, sessionId) {
  try {
    storage?.removeItem?.(draftKey(objectId, sessionId))
    return true
  } catch {
    return false
  }
}

/**
 * Resolve one session's native input facade. Same lookup native-input.js uses.
 * @returns {{ binding: object, resolver: object, input: object } | null}
 */
function composerOf(ctx, sessionId) {
  try {
    const binding = ctx?.get?.('sessions')?.binding?.(sessionId)
    const resolver = ctx?.get?.('conversation')?.input
    if (!binding || !resolver) return null
    const input = resolver.for(binding.ctx)
    if (!input?.state?.getSnapshot) return null
    return { binding, resolver, input }
  } catch {
    return null
  }
}

/** Browser-owned attachment records for the given ids; ids the browser already dropped are omitted. */
function describeAttachments(conversation, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return []
  let resolved = []
  try {
    resolved = conversation?.resolveDraftAttachments?.(ids) || []
  } catch {
    resolved = []
  }
  const byId = new Map()
  for (const attachment of resolved) if (attachment?.id) byId.set(attachment.id, attachment)
  return ids.map((id) => {
    const attachment = byId.get(id)
    const file = attachment?.file
    return {
      id,
      name: typeof file?.name === 'string' ? file.name : '',
      kind: attachment?.kind === 'file' ? 'file' : 'image',
      type: typeof file?.type === 'string' ? file.type : '',
      size: Number.isFinite(file?.size) ? file.size : 0,
      file: file || null,
    }
  })
}

const stripFile = ({ file, ...metadata }) => metadata

/**
 * The per-object + per-session unsent input keeper.
 *
 * @param ctx - client context: `sessions.binding(id)` and the `conversation` service.
 * @param options.storage - localStorage-compatible store (tests inject one).
 * @param options.currentSession - the session the native composer currently shows, for flush().
 * @param options.objectOf - session id → object id, used by flush(); empty falls back to the session key.
 * @param options.now - clock for the saved `at`; tests can pin it.
 */
export function createComposerDrafts(ctx, options = {}) {
  const storage = options.storage || defaultStorage()
  const currentSession = options.currentSession || (() => '')
  const objectOf = options.objectOf || (() => '')
  const ownsSession = options.ownsSession || (() => true)
  const now = options.now || Date.now
  const watchers = new Map()
  // File references are browser-only and cannot be serialized. Keep them for this page lifetime
  // so an attachment released with a disposed session shell can be staged again on return.
  const held = new Map()

  const conversation = () => {
    try { return ctx?.get?.('conversation') || null } catch { return null }
  }

  const heldFor = (sessionId) => {
    let files = held.get(sessionId)
    if (!files) {
      files = new Map()
      held.set(sessionId, files)
    }
    return files
  }

  /** Forget one saved draft, including a session-keyed fallback and held File references. */
  function discard(objectId, sessionId) {
    clearDraft(storage, objectId, sessionId)
    if (objectId) clearDraft(storage, '', sessionId)
    held.get(sessionId)?.clear()
  }

  /** Save the live native draft of one session. Never saves while a message is being admitted. */
  function save(objectId, sessionId) {
    if (!sessionId) return 'skipped'
    const composer = composerOf(ctx, sessionId)
    if (!composer) return 'unavailable'
    let snapshot
    try {
      snapshot = composer.input.state.getSnapshot()
    } catch {
      return 'unavailable'
    }
    if (!snapshot) return 'unavailable'
    const phase = snapshot.phase ?? 'plain'
    if (phase !== 'plain') {
      // The composer clears when the host accepts a message. Do not keep the text that is on
      // its way out: a later return must not bring sent words back. A failed send leaves the
      // draft in the composer, and the next plain-state event saves it again.
      if (phase === 'sending' || phase === 'submitting') discard(objectId, sessionId)
      return 'busy'
    }
    const text = typeof snapshot.draft === 'string' ? snapshot.draft : ''
    const ids = Array.isArray(snapshot.attachmentIds) ? snapshot.attachmentIds : []
    const attachments = describeAttachments(conversation(), ids)
    const files = heldFor(sessionId)
    files.clear()
    for (const attachment of attachments) if (attachment.file) files.set(attachment.id, attachment.file)
    const stored = writeDraft(storage, objectId, sessionId, { text, attachments: attachments.map(stripFile), at: now() })
    // The session fallback (saved before the object was known) is stale once an object key exists.
    if (objectId) clearDraft(storage, '', sessionId)
    if (text.trim() === '' && attachments.length === 0) return 'empty'
    return stored ? 'saved' : 'failed'
  }

  /**
   * Put a saved draft back into an empty native composer.
   * Text is applied before attachments, because an attachment-only draft would make DSH's
   * draft-initialization API keep the existing content.
   */
  function restore(objectId, sessionId) {
    if (!sessionId) return { status: 'skipped', text: 'none', attachments: 0, missing: 0 }
    const saved = readDraft(storage, objectId, sessionId) || (objectId ? readDraft(storage, '', sessionId) : null)
    if (!saved) return { status: 'none', text: 'none', attachments: 0, missing: 0 }
    const composer = composerOf(ctx, sessionId)
    if (!composer) return { status: 'unavailable', text: 'none', attachments: 0, missing: saved.attachments.length }
    let snapshot
    try {
      snapshot = composer.input.state.getSnapshot()
    } catch {
      snapshot = null
    }
    if (!snapshot) return { status: 'unavailable', text: 'none', attachments: 0, missing: saved.attachments.length }
    if ((snapshot.phase ?? 'plain') !== 'plain') return { status: 'busy', text: 'none', attachments: 0, missing: saved.attachments.length }

    const nativeText = typeof snapshot.draft === 'string' ? snapshot.draft : ''
    let applied = false
    if (nativeText.trim() === '' && saved.text.trim() !== '') applied = setText(composer, saved.text)

    const nativeIds = Array.isArray(snapshot.attachmentIds) ? snapshot.attachmentIds : []
    const wanted = saved.attachments.map((attachment) => attachment.id).filter(Boolean)
    const available = new Set()
    try {
      for (const attachment of conversation()?.resolveDraftAttachments?.(wanted) || []) {
        if (attachment?.id) available.add(attachment.id)
      }
    } catch {}
    const add = wanted.filter((id) => available.has(id) && !nativeIds.includes(id))

    // A file released with the old session shell can still be re-staged while this page holds
    // its File object. After a reload nothing is held, so those attachments stay metadata only.
    const missing = wanted.filter((id) => !available.has(id))
    const heldFiles = held.get(sessionId)
    const reheld = missing
      .map((id) => ({ id, file: heldFiles?.get(id) }))
      .filter((entry) => entry.file)
    if (reheld.length && typeof conversation()?.createDrafts === 'function') {
      try {
        const ordinary = composer.binding?.session?.getSnapshot?.()?.subagent === null
        if (ordinary) {
          const created = conversation().createDrafts(sessionId, reheld.map((entry) => entry.file), true)
          reheld.forEach((entry, index) => {
            const made = Array.isArray(created) ? created[index] : null
            if (made?.id) {
              entry.createdId = made.id
              add.push(made.id)
            }
          })
        }
      } catch {}
    }

    if (add.length) {
      try {
        composer.input.addAttachments(add)
      } catch {}
    }

    let after
    try {
      after = composer.input.state.getSnapshot()
    } catch {
      after = snapshot
    }
    const afterIds = Array.isArray(after?.attachmentIds) ? after.attachmentIds : nativeIds
    const current = describeAttachments(conversation(), afterIds)
    // If the text could not be put back (a busy/old shell), keep our copy for the next attempt
    // instead of overwriting it with the still-empty native draft.
    const currentText = nativeText.trim() !== '' || applied
      ? typeof after?.draft === 'string' ? after.draft : saved.text
      : saved.text
    writeDraft(storage, objectId, sessionId, { text: currentText, attachments: current.map(stripFile), at: now() })
    if (objectId) clearDraft(storage, '', sessionId)

    const restoredIds = new Set()
    for (const attachment of saved.attachments) {
      if (!attachment.id) continue
      if (afterIds.includes(attachment.id)) {
        restoredIds.add(attachment.id)
        continue
      }
      // A re-staged File gets a fresh browser id; count it as the same unsent attachment.
      const entry = reheld.find((candidate) => candidate.id === attachment.id)
      if (entry?.createdId && afterIds.includes(entry.createdId)) restoredIds.add(attachment.id)
    }
    const lost = saved.attachments.filter((attachment) => !restoredIds.has(attachment.id))
    if (lost.length > 0) notifyMissing(composer.input, lost)
    return {
      status: 'restored',
      text: applied ? 'applied' : nativeText.trim() ? 'kept' : 'none',
      attachments: restoredIds.size,
      missing: lost.length,
    }
  }

  function setText(composer, text) {
    try {
      if (typeof composer.input.setDraft === 'function') {
        composer.input.setDraft(text)
        return true
      }
    } catch {}
    try {
      const result = composer.resolver?.requestDraftInitialization?.(composer.binding, { prompt: text, whenDraftExists: 'keep' })
      return result === 'applied'
    } catch {
      return false
    }
  }

  function notifyMissing(input, lost) {
    const names = lost.map((attachment) => attachment.name).filter(Boolean).slice(0, 3)
    const more = lost.length > names.length ? ' 等' : ''
    const detail = names.length ? `（${names.join('、')}${more}）` : ''
    try {
      input.notify?.('info', `有 ${lost.length} 个未发送的附件没能带回来${detail}，请重新拖入。`)
    } catch {}
  }

  /** Persist every keystroke of one session, so a reload keeps the text even without a switch hook. */
  function watch(objectId, sessionId) {
    if (!sessionId) return () => {}
    const composer = composerOf(ctx, sessionId)
    if (!composer) return () => {}
    const previous = watchers.get(sessionId)
    previous?.off?.()
    const listener = () => { try { save(objectId, sessionId) } catch {} }
    let off = () => {}
    try {
      off = composer.input.state.subscribe(listener) || (() => {})
    } catch {}
    const entry = { objectId, off }
    watchers.set(sessionId, entry)
    save(objectId, sessionId)
    return () => {
      if (watchers.get(sessionId) !== entry) return
      off()
      watchers.delete(sessionId)
    }
  }

  /** Save the session the native composer is showing (called before a page/session switch and on pagehide). */
  function flush() {
    const sessionId = currentSession()
    if (!sessionId) return 'skipped'
    const objectId = objectOf(sessionId) || ''
    // The pagehide hook runs for the whole app: never touch a conversation this desk does not own.
    if (!objectId && !ownsSession(sessionId)) return 'skipped'
    return save(objectId, sessionId)
  }

  function dispose() {
    for (const entry of watchers.values()) entry.off?.()
    watchers.clear()
  }

  return { save, restore, watch, flush, dispose }
}
