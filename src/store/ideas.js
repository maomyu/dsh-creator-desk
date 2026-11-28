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

export const ideas = {
async addIdea(input = {}) {
    const text = str(input.text, 500)
    need(text, 'EMPTY', '先写一句灵感。')
    let link = ''
    if (input.link) { try { const u = new URL(String(input.link)); if (['https:', 'http:'].includes(u.protocol)) link = u.href } catch {} }
    return this.update((s) => {
      need(s.ideas.length < 2000, 'FULL', '选题箱已满 2000 条，请先清理。')
      const idea = { id: 'idea-' + randomUUID(), kind: 'note', text, link, createdAt: now(), status: 'open' }
      s.ideas.unshift(idea)
      return idea
    })
  },
async receiveTopic(card) {
    const topic = cleanTopic(card)
    need(topic.title && topic.outline.length >= 2, 'BAD_TOPIC', '选题卡缺少标题或结构。')
    return this.update((s) => {
      const existing = topic.radarId && s.ideas.find((i) => i.topic?.radarId === topic.radarId)
      if (existing) return { ...existing, duplicate: true }
      const idea = { id: 'idea-' + randomUUID(), kind: 'radar', text: topic.title, topic, createdAt: now(), status: 'open' }
      s.ideas.unshift(idea)
      return idea
    })
  },
async findTopic(radarId) {
    const s = await this.load()
    const idea = s.ideas.find((i) => i.topic?.radarId === radarId)
    if (!idea) return { found: false }
    const draft = s.drafts.find((d) => d.ideaId === idea.id)
    return { found: true, ideaId: idea.id, draftId: draft?.id || '', title: idea.text }
  },
async removeIdea(id) {
    return this.update((s) => {
      const at = s.ideas.findIndex((i) => i.id === id)
      need(at >= 0, 'NOT_FOUND', '没有这条选题。')
      s.ideas.splice(at, 1)
      return { removed: id }
    })
  },
async assistant() {
    await this.queue
    const findAssistant = state => state.drafts.find(draft => draft.kind === 'desk' && !draft.batchRun)
    const existing = await this.load(findAssistant)
    if (existing) return existing
    return this.update((s) => {
      let a = findAssistant(s)
      if (a) return a
      a = { id: 'desk-' + randomUUID(), kind: 'desk', ideaId: '', title: '工作台', mode: '', platform: 'douyin', source: null,
        versions: { douyin: [], xiaohongshu: [], wechat: [] }, current: { douyin: -1, xiaohongshu: -1, wechat: -1 },
        similarity: null, check: null, cover: null, packages: [], chats: [], createdAt: now(), updatedAt: now() }
      s.drafts.push(a)
      return a
    })
  },
async openStudy(sample = {}) {
    const clean = cleanSample(sample)
    need(clean.title || clean.url, 'BAD_SAMPLE', '这条样本缺少标题和链接。')
    return this.update((s) => {
      const key = clean.evidenceId || `${clean.platform}:${clean.itemId}` || clean.url
      const existing = s.drafts.find((d) => d.kind === 'study' && (d.sample?.evidenceId === clean.evidenceId && clean.evidenceId || `${d.sample?.platform}:${d.sample?.itemId}` === `${clean.platform}:${clean.itemId}` && clean.itemId || d.sample?.url === clean.url && clean.url))
      if (existing) {
        const previous = existing.sample
        const losesAccess = previous.platform === 'xiaohongshu' && /[?&]xsec_token=/.test(previous.url) && !/[?&]xsec_token=/.test(clean.url)
        const url = !clean.url || losesAccess ? previous.url : clean.url
        existing.sample = { ...previous, ...clean, url, evidenceId: clean.evidenceId || previous.evidenceId,
          itemId: clean.itemId || previous.itemId, form: clean.form || previous.form,
          text: clean.text || previous.text, spoken: clean.text ? clean.spoken : previous.spoken }
        const source = existing.source?.sources?.[0]
        if (source) source.url = url
        const fromThisStudy = s.ideas.filter((i) => i.studyId === existing.id)
        for (const idea of fromThisStudy) {
          if (idea.topic?.sources?.[0]) idea.topic.sources[0].url = url
        }
        const ideaIds = new Set(fromThisStudy.map((i) => i.id))
        for (const draft of s.drafts) {
          if (ideaIds.has(draft.ideaId) && draft.source?.sources?.[0]) draft.source.sources[0].url = url
        }
        existing.updatedAt = now()
        return existing
      }
      const d = {
        id: 'study-' + randomUUID(), kind: 'study', key, ideaId: '', title: clean.title.slice(0, 80) || '拆解', mode: '', platform: PLATFORMS[clean.platform] && clean.platform !== 'wechat' ? clean.platform : 'douyin',
        source: { title: clean.title, sources: [{ platform: clean.platform, url: clean.url, title: clean.title, author: clean.author, tags: clean.tags, form: clean.form, spoken: clean.spoken, sampledAt: clean.sampledAt, breakdown: null }], research: clean.research },
        sample: clean, breakdown: null, topics: [],
        versions: Object.fromEntries(BODY_KEYS.map((k) => [k, []])), current: Object.fromEntries(BODY_KEYS.map((k) => [k, -1])),
        kinds: {}, finals: {}, looks: {}, plans: {}, packs: {}, jobs: {}, videos: {}, refs: {},
        similarity: null, check: null, cover: null, media: [], video: null, packages: [], chats: [], createdAt: now(), updatedAt: now(),
      }
      s.drafts.unshift(d)
      return d
    })
  },
async batchFor(samples = [], note = '') {
    const pool = (Array.isArray(samples) ? samples : []).slice(0, 10).map(cleanSample).filter((x) => x.title || x.url)
    need(pool.length, 'NO_SAMPLES', '没有带来样本。')
    return this.update((s) => {
      const d = { id: 'desk-' + randomUUID(), kind: 'desk', batchRun: true, title: '样本选题', platform: pool[0].platform || 'douyin',
        batch: pool, batchNote: str(note, 200), createdAt: now(), updatedAt: now() }
      s.drafts.push(d)
      return { id: d.id, count: pool.length }
    })
  },
async saveBreakdown(id, input = {}) {
    const b = { hook: str(input.hook, 600), rhythm: str(input.rhythm, 600), proof: str(input.proof, 600), ending: str(input.ending, 600) }
    need(Object.values(b).every(Boolean), 'BAD_BREAKDOWN', '四段都要写：3 秒钩子、信息节奏、证明方式、结尾动作。')
    const basis = ['frames', 'transcript', 'text', 'title'].includes(input.basis) ? input.basis : 'text'
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id && x.kind === 'study')
      need(d, 'NOT_FOUND', '没有这条拆解。')
      d.breakdown = { ...b, basis, note: str(input.note, 800), at: now() }
      d.source.sources[0].breakdown = { hook: b.hook, rhythm: b.rhythm, proof: b.proof, ending: b.ending }
      d.updatedAt = now()
      return d
    })
  },
async saveTopic(input = {}, samples = []) {
    const title = str(input.title, 80)
    need(title, 'BAD_TOPIC', '选题需要一个名字。')
    const outline = list(input.outline, 6, 160)
    need(outline.length >= 2, 'BAD_TOPIC', '结构至少两段，每段一句「画面 + 说什么」。')
    const sources = samples.slice(0, 10).map((x) => {
      const c = cleanSample(x)
      return { platform: c.platform, url: c.url, title: c.title, author: c.author, tags: c.tags, form: c.form, spoken: c.spoken, sampledAt: c.sampledAt, breakdown: x.breakdown || null }
    })
    need(sources.length, 'BAD_TOPIC', '选题卡至少要有一条样本作依据。')
    const topic = {
      radarId: '', title, headlines: list(input.headlines, 3, 60), hook: str(input.hook, 200), outline, materials: list(input.materials, 8, 120),
      platform: PLATFORMS[input.platform] ? input.platform : sources[0].platform || 'douyin', reason: str(input.reason, 800), sources,
      research: samples[0]?.research ? { id: str(samples[0].research.id, 100), title: str(samples[0].research.title, 40) } : null,
      from: input.studyId ? 'breakdown' : 'samples',
    }
    return this.update((s) => {
      const idea = { id: 'idea-' + randomUUID(), kind: 'radar', text: title, topic, createdAt: now(), status: 'open', ...(input.studyId ? { studyId: str(input.studyId, 80) } : {}) }
      s.ideas.unshift(idea)
      if (input.studyId) { const d = s.drafts.find((x) => x.id === input.studyId && x.kind === 'study'); if (d) d.topics = [...(d.topics || []), idea.id] }
      return idea
    })
  },
async openDraft(input = {}) {
    return this.update(async (s) => {
      const idea = input.ideaId ? s.ideas.find((i) => i.id === input.ideaId) : null
      if (input.ideaId) need(idea, 'NOT_FOUND', '没有这条选题。')
      const creationKey = str(input.creationKey, 150)
      const existing = idea ? s.drafts.find((d) => d.ideaId === idea.id)
        : creationKey ? s.drafts.find((d) => d.creationKey === creationKey) : null
      const study = idea?.studyId && s.drafts.find((d) => d.id === idea.studyId && d.kind === 'study')
      if (existing) {
        if (!existing.restartedFrom) await this.copyStudyReference(study, existing)
        return existing
      }
      const platform = PLATFORMS[input.platform] ? input.platform : idea?.topic?.platform || 'douyin'
      const draft = blankDraft({ ideaId: idea?.id, title: idea?.text || str(input.title, 80) || '新稿子', platform, source: idea?.topic, link: idea?.link })
      if (creationKey) draft.creationKey = creationKey
      if (draft.source) {
        for (const p of ['douyin', 'xiaohongshu']) {
          const form = suggestForm(draft, p)
          draft.kinds[p] = form === 'video' ? { form, way: suggestWay(draft) } : { form }
        }
      }
      await this.copyStudyReference(study, draft)
      s.drafts.unshift(draft)
      if (idea) idea.status = 'writing'
      return draft
    })
  },
async restartDraft(id, { platform, form } = {}) {
    return this.update((state) => {
      const previous = state.drafts.find((d) => d.id === id && d.kind !== 'desk' && d.kind !== 'study')
      need(previous, 'NOT_FOUND', '没有找到要重新开始的稿子。')
      const idea = state.ideas.find((item) => item.id === previous.ideaId)
      const target = PLATFORMS[platform] ? platform : previous.platform
      const draft = blankDraft({ ideaId: idea?.id, title: previous.topicTitle || idea?.text || previous.source?.title || previous.title,
        platform: target, source: previous.source, link: previous.link || idea?.link })
      draft.restartedFrom = previous.id
      const referenceLink = draftSourceLink(previous, target)
      if (referenceLink) draft.referenceLinks = { [target]: referenceLink }
      const nextForm = FORMS_OF[target].includes(form) ? form : kindOf(previous, target).form
      const way = target === previous.platform ? previous.kinds?.[target]?.way : undefined
      draft.kinds[target] = { form: nextForm, ...(nextForm === 'video' && NEW_WAYS.includes(way) ? { way } : {}) }
      state.drafts.unshift(draft)
      return draft
    })
  },
async copyStudyReference(study, draft) {
    const platform = draft.platform
    if (!study || !FORMS_OF[platform]?.includes('video') || draft.referenceHandoff || draft.refs[platform]) return
    const ref = study.refs?.[study.platform]
    if (!ref?.shots.length || !FORMS_OF[study.platform]?.includes('video')) return
    const root = await this.root()
    const folder = (id) => join(root, 'media', id.replace(/[^a-zA-Z0-9-]/g, ''))
    const sourceRoot = join(folder(study.id), `ref-${study.platform}`)
    const source = dirname(ref.shots[0].path)
    if (source !== sourceRoot && (dirname(source) !== sourceRoot || !/^asset-[a-z0-9]+$/iu.test(basename(source)))) return
    const parent = folder(draft.id)
    const target = join(parent, `ref-${platform}`)
    const files = [...ref.shots.map((shot) => shot.path), ...(ref.video ? [ref.video] : [])]
    await mkdir(parent, { recursive: true, mode: 0o700 })
    const staging = await mkdtemp(join(parent, '.reference-'))
    try {
      for (const file of files) {
        if (file !== join(source, basename(file)) || await realpath(file) !== file || !(await lstat(file)).isFile()) return
        await copyFile(file, join(staging, basename(file)), constants.COPYFILE_FICLONE)
      }
      await rename(staging, target)
      draft.refs[platform] = {
        ...ref,
        shots: ref.shots.map((shot) => ({ ...shot, path: join(target, basename(shot.path)) })),
        ...(ref.video ? { video: join(target, basename(ref.video)) } : {}),
      }
      draft.referenceHandoff = true
      draft.updatedAt = now()
    } catch (error) {
      // A legacy study may point to files already deleted, or a manual upload
      // may have been started. Leave the draft usable in either case.
      if (!['ENOENT', 'EEXIST', 'ENOTEMPTY'].includes(error?.code)) throw error
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }
}
