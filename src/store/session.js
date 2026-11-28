import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { referenceKey, remakeInputKey, videoAudioSources } from '../remake-data.js'
import { THEMES } from '../publish/themes.js'
import { filmPoster } from '../film-poster.js'
import { isXhsShortLink, xhsNoteId } from '../xhs-links.js'
import { draftSourceLink } from '../source-link.js'
import { BODY_KEYS, FORMS_OF, LOOKS, NEW_WAYS, PACKS, PICTURE_DEFAULT, WAYS, bodyKey, clampPictures, pictureCount, cleanPlan, editVersionToken, formOfKey, kindOf, packageKey, platformOfKey, referencePlanError, suggestForm, suggestWay, versionMark } from '../flow.js'
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { MEDIA_ROLES, IMAGE_TYPES, VIDEO_TYPES, sniffMedia, DeskError, need, PLATFORMS, MODES, now, str, list, empty, MAX_VERSIONS, cleanTopic, cleanSample, cleanBody, cleanDirections, editVideoLines, wordCount, blankDraft, upgradeDraft, narrationHistory, sentencesOf, longestShared, kickoffOf } from './core.js'

export const session = {
sessionOwner(sessionId) { return this.owners?.get(sessionId) || '' },
readSessionOwner(sessionId) { return this.load(() => this.sessionOwner(sessionId)) },
indexSessions(s) {
    this.owners = new Map()
    // 移交记录只负责导航，归属来自接收项目自己的新旧会话。
    for (const d of s.drafts || []) {
      // 以前的对话（5a 第 2 项）仍属于这篇：切回去时工具和说明照常挂上。
      for (const p of d.pastSessions || []) if (p?.sessionId && !p.movedTo) this.owners.set(p.sessionId, d.id)
      // 旧数据里各列表页自己的对话（0.12 起不再新建），仍算这份工作台的。
      for (const v of Object.values(d.pageSessions || {})) if (v?.sessionId) this.owners.set(v.sessionId, d.id)
    }
    for (const d of s.drafts || []) if (d.sessionId) this.owners.set(d.sessionId, d.id)
  },
async newSession(id, sessionId) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      need(sessionId && sessionId !== d.sessionId, 'BAD_SESSION', '新对话没有建好。')
      const past = (d.pastSessions || []).filter((p) => p.sessionId !== sessionId && p.sessionId !== d.sessionId)
      if (d.sessionId) past.unshift({ sessionId: d.sessionId, at: now() })
      d.pastSessions = past
      d.sessionId = sessionId
      // 新对话消息为空，稿件及成果仍属于同一项目。
      d.freshSession = sessionId
      return d
    })
  },
async clearFresh(id, sessionId) {
    // Only the first turn changes this flag. Later tool steps on the same
    // conversation must not rewrite the entire workspace for a no-op.
    await this.queue
    const current = await this.load(state => state.drafts.find(draft => draft.id === id) || state)
    if (current.freshSession !== sessionId) return current
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      if (d && d.freshSession === sessionId) d.freshSession = ''
      return d || s
    })
  },
/**
 * 切到这篇的另一段对话。
 *
 * `keep` 为真时只是「看一眼」：不把这段扶正成这一篇的当前会话。
 * 「以前的对话」菜单就是看一眼——扶正会让下次打开工作台落在另一段上，
 * 看起来就是「每次打开对话记录都不一样」。
 */
  async switchSession(id, sessionId, { keep = false } = {}) {
    const select = (s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      if (d.sessionId === sessionId) return d
      const past = (d.pastSessions || []).some(p => p.sessionId === sessionId && !p.movedTo)
      const legacyPage = keep && Object.values(d.pageSessions || {}).some(page => page?.sessionId === sessionId)
      need(past || legacyPage, 'NOT_FOUND', '这段对话不属于这篇。')
      if (keep) return d
      d.freshSession = ''
      const remaining = d.pastSessions.filter(p => p.sessionId !== sessionId)
      if (d.sessionId) remaining.unshift({ sessionId: d.sessionId, at: now() })
      d.pastSessions = remaining
      d.sessionId = sessionId
      return d
    }
    return keep ? this.load(select) : this.update(select)
  },
/**
 * 这段对话改归这篇稿子。
 *
 * 用户在首页对话里说一句，助手因此开了一篇稿子：这段对话本来就是「这篇稿子」的，
 * 不给它就会留在首页，而新稿子另开一段空的——用户回头既找不到自己的话，也接不上。
 */
  async bindSession(id, sessionId) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.sessionId = sessionId
      d.freshSession = ''
      // 别处还挂着同一段会话的，摘掉，免得两篇都说这是自己的当前对话。
      for (const other of s.drafts) {
        if (other === d) continue
        if (other.sessionId === sessionId) other.sessionId = ''
        other.pastSessions = (other.pastSessions || []).filter((p) => p.sessionId !== sessionId)
      }
      return d
    })
  },
  /** Claim a general desk chat for a new draft in one durable write. */
  async claimDraftSession(id, sessionId) {
    return this.update((state) => {
      const target = state.drafts.find(item => item.id === id)
      const from = state.drafts.find(item => item.id === this.sessionOwner(sessionId))
      if (!target || target.kind === 'desk' || target.kind === 'study' || target.sessionId
          || from?.kind !== 'desk' || from.batchRun) return null
      target.sessionId = sessionId
      target.freshSession = ''
      handOverSession(from, sessionId, id)
      return { draft: target, previousId: from.id }
    })
  },
  /** 这段对话从 fromId 转到 toId：在 fromId 那边留一条，点得回去。 */
  async handOver(fromId, sessionId, toId) {
    return this.update((s) => {
      const from = s.drafts.find((x) => x.id === fromId)
      if (!from) return from
      handOverSession(from, sessionId, toId)
      return from
    })
  },
  async openReferenceDraft(sessionId, { name, kind, selectForm = true } = {}) {
    need(kind === 'video' || kind === 'images', 'BAD_MEDIA', '原素材需要一个视频或一组图片。')
    return this.update((state) => {
      const owner = state.drafts.find((draft) => draft.id === this.sessionOwner(sessionId))
      need(owner && owner.kind !== 'study' && !owner.batchRun, 'BAD_SESSION', '请在自媒体工作台的稿件或新对话里添加原素材。')
      if (owner.kind !== 'desk') return owner
      const title = str(String(name || '').split(/[\\/]/u).at(-1).replace(/\.[a-z0-9]{2,5}$/iu, ''), 80) || '新稿子'
      const draft = blankDraft({ title, platform: 'xiaohongshu' })
      if (selectForm) draft.kinds.xiaohongshu = { form: kind === 'video' ? 'video' : 'note' }
      draft.sessionId = sessionId
      handOverSession(owner, sessionId, draft.id)
      state.drafts.unshift(draft)
      return draft
    })
  },
async setSession(id, sessionId) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.sessionId = sessionId
      return d
    })
  },
async linkChat(id, sessionId, patch = {}) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const at = d.chats.findIndex((c) => c.sessionId === sessionId)
      const next = { ...(at >= 0 ? d.chats[at] : { sessionId, createdAt: Date.now(), turns: 0 }), ...patch, sessionId, updatedAt: Date.now() }
      if (at >= 0) d.chats[at] = next
      else d.chats.unshift(next)
      return next
    })
  }
}

function handOverSession(from, sessionId, toId) {
  const history = (from.pastSessions || []).filter((item) => item.sessionId !== sessionId)
  from.pastSessions = [{ sessionId, at: now(), movedTo: toId }, ...history]
  if (from.sessionId === sessionId) {
    from.sessionId = ''
    from.freshSession = ''
  }
}
