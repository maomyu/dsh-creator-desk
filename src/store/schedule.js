import { historyIndex } from '../session-progress.js'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { referenceKey, remakeInputKey, videoAudioSources } from '../remake-data.js'
import { THEMES } from '../publish/themes.js'
import { filmPoster } from '../film-poster.js'
import { isXhsShortLink } from '../xhs-links.js'
import { draftSourceLink, linkWorkId } from '../source-link.js'
import { originWorkIds, rotateOrigin } from '../work-identity.js'
import { BODY_KEYS, FORMS_OF, LOOKS, NEW_WAYS, PACKS, PICTURE_DEFAULT, WAYS, bodyKey, clampPictures, isVersionFinal, pictureCount, cleanPlan, editVersionToken, formOfKey, kindOf, packageKey, platformOfKey, referencePlanError, suggestForm, suggestWay, versionMark } from '../flow.js'
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { MEDIA_ROLES, IMAGE_TYPES, VIDEO_TYPES, sniffMedia, DeskError, need, PLATFORMS, MODES, now, str, list, empty, MAX_VERSIONS, cleanTopic, cleanSample, cleanBody, cleanDirections, editVideoLines, wordCount, blankDraft, upgradeDraft, narrationHistory, sentencesOf, longestShared, kickoffOf } from './core.js'

export const schedule = {
async schedule(input) {
    const at = new Date(input.at)
    need(Number.isFinite(at.getTime()), 'BAD_TIME', '排期时间无法识别。')
    need(PLATFORMS[input.platform], 'BAD_PLATFORM', '平台只能是抖音、小红书或公众号。')
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === input.draftId)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const titleOf = () => { const { key } = kindOf(d, input.platform); return d.versions?.[key]?.[d.current?.[key]]?.body?.title || d.title }
      const existing = s.schedule.find((x) => x.draftId === d.id && x.platform === input.platform)
      if (existing) { existing.at = at.toISOString(); existing.status = 'planned'; existing.title = titleOf(); return existing }
      const slot = { id: 'slot-' + randomUUID(), draftId: d.id, title: titleOf(), platform: input.platform, at: at.toISOString(), status: 'planned' }
      s.schedule.push(slot)
      return slot
    })
  },
async markPublished(slotId) {
    return this.update((s) => {
      const slot = s.schedule.find((x) => x.id === slotId)
      need(slot, 'NOT_FOUND', '没有这条排期。')
      slot.status = 'published'
      slot.publishedAt = now()
      return slot
    })
  },
async unschedule(slotId) {
    return this.update((s) => {
      const at = s.schedule.findIndex((x) => x.id === slotId)
      need(at >= 0, 'NOT_FOUND', '没有这条排期。')
      s.schedule.splice(at, 1)
      return { removed: slotId }
    })
  },
async saveWork(input) {
    const title = str(input.title, 200)
    need(title, 'EMPTY', '作品需要标题。')
    need(PLATFORMS[input.platform], 'BAD_PLATFORM', '平台只能是抖音、小红书或公众号。')
    const num = (v) => (v === undefined || v === null || v === '' ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : null)
    return this.update((s) => {
      const existing = s.works.find((w) => w.title === title && w.platform === input.platform)
      const row = {
        id: existing?.id || 'work-' + randomUUID(), title, platform: input.platform,
        ...(FORMS_OF[input.platform]?.includes(input.form) && {form: input.form}),
        publishedAt: str(input.publishedAt, 40), draftId: str(input.draftId, 100),
        views: num(input.views), likes: num(input.likes), comments: num(input.comments), collects: num(input.collects), shares: num(input.shares),
        source: input.source === 'tikhub' ? 'tikhub' : 'manual', updatedAt: now(),
      }
      if (existing) Object.assign(existing, row)
      else s.works.unshift(row)
      return row
    })
  },
async saveRule(input) {
    const text = str(input.text, 120)
    need(text, 'EMPTY', '规则不能为空。')
    return this.update((s) => {
      const rule = { id: 'rule-' + randomUUID(), text, basis: str(input.basis, 200), evidence: list(input.evidence, 10, 100), adopted: false, createdAt: now() }
      s.rules.unshift(rule)
      return rule
    })
  },
async adoptRule(id, adopted = true) {
    return this.update((s) => {
      const r = s.rules.find((x) => x.id === id)
      need(r, 'NOT_FOUND', '没有这条规则。')
      r.adopted = adopted
      return r
    })
  },
async setTheme(id, theme) {
    need(THEMES[theme], 'BAD_THEME', `排版风格只能是：${Object.values(THEMES).map((t) => t.label).join('、')}。`)
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.wechatTheme = theme
      d.updatedAt = now()
      return d
    })
  },
async swapLink(id, { from, to, resolvedFrom, note = '' } = {}) {
    // 原帖身份（B）：换链接只认同一个 workId；分享短链先按展开后的完整落地链认。
    const short = isXhsShortLink(from)
    const fromWork = linkWorkId(from) || (short ? linkWorkId(resolvedFrom) : '')
    const toWork = linkWorkId(to)
    need(fromWork && fromWork === toWork, 'NOT_SAME_NOTE', '新链接不是同一条作品，没有替换。')
    let next = ''
    try { const u = new URL(String(to)); need(u.protocol === 'https:' && !u.username && !u.password, 'BAD_URL', '链接要是 https。'); next = u.href } catch (e) { if (e.code) throw e; need(false, 'BAD_URL', '这不是一个完整的链接。') }
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      // 旧稿没有 origins：从现有链接认出的作品身份也要对得上，不能拿另一篇把它改掉。
      const known = originWorkIds(d)
      need(!known.size || known.has(fromWork), 'LINK_CHANGED', '原分享链接已改变，请重新读取当前稿件。')
      const shareUrls = new Set(Object.values(d.origins || {}).filter((src) => src?.workId === fromWork && src.shareUrl).map((src) => src.shareUrl))
      if (short) need([d.link, d.sample?.url, ...Object.values(d.referenceLinks || {}), ...Object.values(d.refs || {}).map(ref => ref?.sourceUrl), ...(d.source?.sources || []).map(x => x.url)].includes(from),
        'LINK_CHANGED', '原分享链接已改变，请重新读取当前稿件。')
      const at = now()
      const same = (url) => linkWorkId(url) === fromWork || (short && url === from) || shareUrls.has(url)
      const swap = (src) => {
        if (!src || !same(src.url) || src.url === next) return
        src.history = [{ url: src.url, until: at, note: str(note, 40) }, ...(src.history || [])].slice(0, 10)
        src.url = next; src.linkAt = at
      }
      for (const src of d.source?.sources || []) swap(src)
      swap(d.sample)
      if (same(d.link) && d.link !== next) {
        d.linkHistory = [{ url: d.link, until: at, note: str(note, 40) }, ...(d.linkHistory || [])].slice(0, 10)
        d.link = next
      }
      for (const [p, url] of Object.entries(d.referenceLinks || {})) if (same(url)) d.referenceLinks[p] = next
      for (const ref of Object.values(d.refs || {})) if (same(ref?.sourceUrl)) ref.sourceUrl = next
      if (same(d.uploadAsk?.url)) d.uploadAsk.url = next
      // 原始分享链和采集时间不动；换下来的完整落地链进 history。
      rotateOrigin(d, fromWork, { shareUrl: short ? from : '', url: next, at, note: str(note, 40), priorUrl: from })
      d.updatedAt = at
      return d
    })
  },
async overview(surface) {
    return this.load(state => {
      const overview = overviewOf(state, surface)
      return surface === 'history' ? historyIndex(overview) : overview
    })
  }
}

function overviewOf(s, surface) {
  const totals = s.works.reduce((a, w) => ({ views: a.views + (w.views || 0), likes: a.likes + (w.likes || 0) }), { views: 0, likes: 0 })
  return {
    ideas: s.ideas,
    assistantId: s.drafts.find((d) => d.kind === 'desk' && !d.batchRun)?.id || '',
    // Which DSH session belongs to which object (插件规划/39d): the header and the pages use it.
    // 列表页各自的对话也算这一台的（页面标在 page 上）：标题和工作台名一致，只是替哪一页干活不同。
    sessions: (() => {
      // 「以前的对话」先放，「当前对话」后放：同一段会话两边都有时，当前的那条说了算。
      const rows = []
      for (const d of s.drafts) {
        const base = { id: d.id, kind: d.kind === 'study' ? 'study' : d.kind === 'desk' ? 'desk' : 'draft', title: d.title, ...(d.batchRun && { batchRun: true }) }
        for (const p of d.pastSessions || []) {
          if (!p.movedTo) rows.push([p.sessionId, { ...base, past: true, ...(p.page && { page: p.page }) }])
        }
        // 旧数据：各列表页自己的对话（0.12 起不再新建），算这份工作台的旧对话。
        for (const [page, v] of Object.entries(d.pageSessions || {})) if (v?.sessionId) rows.push([v.sessionId, { ...base, past: true, page }])
      }
      for (const d of s.drafts) {
        if (!d.sessionId) continue
        const base = { id: d.id, kind: d.kind === 'study' ? 'study' : d.kind === 'desk' ? 'desk' : 'draft', title: d.title, ...(d.batchRun && { batchRun: true }) }
        rows.push([d.sessionId, { ...base, ...(d.freshSession === d.sessionId && { fresh: true }) }])
      }
      return Object.fromEntries(rows)
    })(),
    studies: s.drafts.filter((d) => d.kind === 'study').map(({ versions, chats, media, ...d }) => ({ id: d.id, title: d.title, sample: d.sample, breakdown: d.breakdown || null, topics: d.topics || [], refs: Object.keys(d.refs || {}), createdAt: d.createdAt, updatedAt: d.updatedAt, status: d.breakdown ? 'done' : 'open' })),
    drafts: s.drafts.filter((d) => d.kind !== 'desk' && d.kind !== 'study').map((draft) => {
      const { versions, chats, ...d } = draft
      const { key, form, way } = kindOf(d, d.platform)
      const ready = Object.keys(PLATFORMS).map((p) => { const k = kindOf(d, p).key; const v = versions[k]?.[d.current[k]]; return v ? { platform: p, title: v.body.title } : null }).filter(Boolean)
      // 哪些平台的「当前这一版」定过稿：排期卡按这个判已定稿，光有 finals 记录不够。
      const finalKeys = BODY_KEYS.filter((k) => isVersionFinal(draft, k))
      // Detailed plans and media are loaded separately for the selected draft.
      const row = surface === 'stage' ? { id: d.id, title: d.title, platform: d.platform, kinds: d.kinds } : d
      return { ...row, form, way, words: versions[key]?.[d.current[key]]?.words || 0, hasVersion: d.current[key] >= 0, ready, finalKeys }
    }),
    schedule: [...s.schedule].sort((a, b) => (a.at < b.at ? -1 : 1)).map((x) => { const d = s.drafts.find((y) => y.id === x.draftId); if (!d) return x; const { key } = kindOf(d, x.platform); return { ...x, title: d.versions?.[key]?.[d.current?.[key]]?.body?.title || x.title } }),
    works: s.works,
    rules: s.rules,
    prefs: { pictures: { ...PICTURE_DEFAULT, ...(s.prefs?.pictures || {}) } },
    totals,
  }
}
