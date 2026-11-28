import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { referenceKey, remakeInputKey, videoAudioSources } from '../remake-data.js'
import { THEMES } from '../publish/themes.js'
import { filmPoster } from '../film-poster.js'
import { isXhsShortLink, xhsNoteId } from '../xhs-links.js'
import { draftSourceLink, hasOriginal } from '../source-link.js'
import { BODY_KEYS, FORMS_OF, LOOKS, NEW_WAYS, PACKS, PICTURE_DEFAULT, WAYS, bodyKey, clampPictures, pictureCount, cleanPlan, editVersionToken, formOfKey, kindOf, packageKey, platformOfKey, polledFilmJob, referencePlanError, suggestForm, suggestWay, versionMark } from '../flow.js'
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { MEDIA_ROLES, IMAGE_TYPES, VIDEO_TYPES, sniffMedia, DeskError, need, PLATFORMS, MODES, now, str, list, empty, MAX_VERSIONS, cleanTopic, cleanSample, cleanBody, cleanDirections, editVideoLines, wordCount, blankDraft, upgradeDraft, narrationHistory, sentencesOf, longestShared, kickoffOf } from './core.js'
import { narrationView, planVoiceBasis, syncNarration } from '../narration.js'

export const drafts = {
async setMode(id, mode, requestedPlatform) {
    need(MODES[mode], 'BAD_MODE', '写法只能是复刻、仿写、改写或原创。')
    let local
    if (mode === 'replicate') {
      const draft = await this.draft(id)
      const platform = requestedPlatform || draft.platform
      const ref = draft.refs?.[platform]
      if (!draft.source && ref?.at && hasOriginal(draft, platform)) {
        const paths = [...ref.shots.map(shot => shot.path), ...(ref.video ? [ref.video] : [])]
        const present = await Promise.all(paths.map(path => typeof path === 'string' &&
          stat(path).then(info => info.isFile() && info.size > 0, () => false)))
        if (present.every(Boolean)) local = { platform, ref }
      }
    }
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const sameReference = local && hasOriginal(d, local.platform) && isDeepStrictEqual(d.refs[local.platform], local.ref)
      need(mode === 'original' || d.source || sameReference, 'NO_SOURCE', '复刻、仿写、改写需要一张来自爆款雷达的选题卡。')
      d.mode = mode
      d.updatedAt = now()
      return d
    })
  },
async renameEmptyDraft(id, title, expected) {
    return this.update(state => {
      const draft = state.drafts.find(item => item.id === id)
      need(draft && draft.kind !== 'desk' && draft.kind !== 'study', 'NOT_FOUND', '没有这篇稿子。')
      need(draft.title === expected && !Object.values(draft.versions).some(list => list.length), 'VERSION_CONFLICT', '稿件已有更新，请先核对。')
      draft.title = str(title, 80)
      need(draft.title, 'EMPTY', '稿子需要一个标题。')
      draft.updatedAt = now()
      return draft
    })
  },
async saveVersion(id, platform, input, note = '', { edit } = {}) {
    need(PLATFORMS[platform], 'BAD_PLATFORM', '平台只能是抖音、小红书或公众号。')
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const previous = kindOf(d, platform)
      const changesTitle = !edit || Object.hasOwn(input, 'title')
      const editForm = edit?.form || previous.form
      if (edit) {
        need(editForm === previous.form || edit.expected, 'VERSION_CHANGED', '当前平台形式已切换，请回到对应版本再保存。')
        need(FORMS_OF[platform].includes(editForm), 'BAD_FORM', '这个平台没有这种内容形式。')
        const key = bodyKey(platform, editForm)
        const base = d.versions[key]?.[d.current[key]]
        need(base, 'EMPTY', '还没有稿子可以改。')
        need(!edit.expected || edit.expected === editVersionToken(base), 'VERSION_CONFLICT', '已有新版本。请先核对，你的修改仍在编辑框。')
        const script = input.script
        input = { ...base.body, ...input, form: editForm, by: 'user' }
        if (editForm === 'video' && typeof script === 'string') input.shots = editVideoLines(script, base.body.shots)
      }
      // A version says which form it is; saving one switches the platform to that form.
      if (input.form && FORMS_OF[platform].includes(input.form)) d.kinds[platform] = { ...d.kinds[platform], form: input.form }
      if (input.way && (NEW_WAYS.includes(input.way) || input.way === d.kinds[platform]?.way)) d.kinds[platform] = { ...d.kinds[platform], way: input.way }
      const { form, key, way } = kindOf(d, platform)
      const body = cleanBody(key, input)
      need(body.title, 'EMPTY', '稿子需要一个标题。')
      need(form !== 'video' || body.shots.length >= (edit ? 1 : 2), 'EMPTY', edit ? '视频稿需要旁白或画面描述。' : '视频稿至少两段。')
      need(form !== 'note' || body.body || body.pages.length, 'EMPTY', '图文需要正文或分页。')
      need(form !== 'article' || body.markdown.length >= 20, 'EMPTY', '公众号正文太短。')
      const list = d.versions[key]
      const base = list[d.current[key]]
      if (!isDeepStrictEqual(base?.body, body)) {
        if (form === 'video' && base && !isDeepStrictEqual(base.body.shots.map(shot => shot.line), body.shots.map(shot => shot.line)) && edit && d.plans?.[platform]?.final) {
          d.plans[platform].final = false
        }
        // Undo then edit: the abandoned future is dropped, like any editor.
        list.splice(d.current[key] + 1)
        const scriptEdited = form === 'video' && edit && (typeof input.script === 'string' || Array.isArray(input.shots) || base?.scriptEdited)
        list.push({ at: now(), note: str(note, 80), body, words: wordCount(key, body), by: input.by === 'user' ? 'user' : 'assistant', ...(scriptEdited ? { scriptEdited: true } : {}) })
        if (list.length > MAX_VERSIONS) {
          const plan = form === 'video' && d.plans?.[platform]
          if (plan && !plan.voiceBasis) plan.voiceBasis = planVoiceBasis(d, platform, plan, plan.at, plan)
          list.splice(0, list.length - MAX_VERSIONS)
        }
        d.current[key] = list.length - 1
        // 改稿后按新台词重算旁白：对得上的还有效，改过的标「待重新配音」，旧版一条不删。
        syncNarration(d, platform)
      } else if (d.platform === platform && d.title === body.title && previous.key === key && previous.way === way) return d
      d.platform = platform
      if (changesTitle) d.title = body.title
      d.similarity = null
      d.check = null
      d.updatedAt = now()
      return d
    })
  },
async step(id, platform, delta, { form, expected } = {}) {
    need(PLATFORMS[platform], 'BAD_PLATFORM', '平台只能是抖音、小红书或公众号。')
    need(!form || FORMS_OF[platform].includes(form), 'BAD_FORM', '这个平台没有这种内容形式。')
    need(delta === 1 || delta === -1, 'BAD_STEP', '一次只能撤回或重做一版。')
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const key = form ? bodyKey(platform, form) : kindOf(d, platform).key
      need(!expected || expected === editVersionToken(d.versions[key]?.[d.current[key]]), 'VERSION_CONFLICT', '已有新版本，本次撤回没有执行。')
      const oldTitle = d.versions[key]?.[d.current[key]]?.body.title
      const next = d.current[key] + delta
      need(next >= 0 && next < d.versions[key].length, 'NO_STEP', delta < 0 ? '已经是最早的版本。' : '已经是最新的版本。')
      d.current[key] = next
      syncNarration(d, platform)
      if (form) d.kinds[platform] = { ...d.kinds[platform], form }
      d.platform = platform
      if (!expected || oldTitle !== d.versions[key][next].body.title) d.title = d.versions[key][next].body.title
      d.updatedAt = now()
      return d
    })
  },
async similarity(id, originText = '') {
    const s = await this.load()
    const d = s.drafts.find((x) => x.id === id)
    need(d, 'NOT_FOUND', '没有这篇稿子。')
    const { key, form } = kindOf(d, d.platform)
    const v = d.versions[key][d.current[key]]
    need(v, 'EMPTY', '还没有成稿。')
    const mine = sentencesOf(form, v.body)
    // The original's own words when the radar has them (transcript or post body), plus what the topic card carries.
    const said = String(originText || '').split(/[\n。！？!?；;]/).map((x) => x.replace(/^\d+:\d{2}\s+/, '').trim()).filter((x) => [...x].length >= 6).slice(0, 400)
    const theirs = (d.source?.sources || []).flatMap((x) => [x.title, ...(x.breakdown ? [x.breakdown.hook] : [])]).concat(d.source ? [d.source.hook, ...d.source.headlines] : [], said).filter(Boolean)
    const hits = []
    for (const line of mine) {
      for (const other of theirs) {
        const run = longestShared(line, other)
        if (run.length >= 8) { hits.push({ line, source: other, shared: run }); break }
      }
    }
    const result = { at: now(), checked: mine.length, against: said.length ? 'full' : 'card', hits: hits.slice(0, 20), borrowed: d.mode === 'replicate' ? 4 : d.mode === 'imitate' ? 2 : 0 }
    await this.update((st) => { const x = st.drafts.find((y) => y.id === id); if (x) x.similarity = result })
    return result
  },
async saveCheck(id, input) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.check = { at: now(), ok: input.ok === true, items: list(input.items, 12, 200), fixes: list(input.fixes, 12, 200) }
      return d
    })
  },
async setKind(id, platform, { form, way } = {}) {
    need(PLATFORMS[platform], 'BAD_PLATFORM', '平台只能是抖音、小红书或公众号。')
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const k = { ...d.kinds[platform] }
      if (form) { need(FORMS_OF[platform].includes(form), 'BAD_FORM', `${PLATFORMS[platform]}不能做这种形式。`); k.form = form }
      if (way) { need(NEW_WAYS.includes(way) || (way === k.way && WAYS[way]), 'BAD_WAY', '做法只能是网感口播或复刻原片。'); k.way = way }
      d.kinds = { ...d.kinds, [platform]: k }
      syncNarration(d, platform)
      d.platform = platform
      d.updatedAt = now()
      return d
    })
  },
async setFinal(id, platform, final = true) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const { key } = kindOf(d, platform)
      const v = d.versions[key]?.[d.current[key]]
      need(v, 'EMPTY', '还没有稿子可以定。')
      d.finals = { ...d.finals }
      if (final) d.finals[key] = { version: versionMark(v), at: now() }
      else delete d.finals[key]
      d.updatedAt = now()
      return d
    })
  },
async setLook(id, platform, look = {}) {
    need(LOOKS[look.from], 'BAD_LOOK', '画风来源只能是跟对标、风格库或助手定。')
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      need(look.from !== 'library' || str(look.style, 80), 'NO_STYLE', '请从风格库里选一个风格。')
      const prev = d.looks?.[platform]
      const same = prev && prev.from === look.from && prev.style === str(look.style, 80)
      // 助手定：the assistant's 2–3 directions stay with the look; the chosen one's prompt is the
      // note the pictures use. Edits are kept per direction so switching back does not lose them.
      const dirs = look.from === 'auto' ? cleanDirections(look.directions ?? (prev?.from === 'auto' ? prev.directions : null)) : []
      const pick = dirs.length ? Math.max(0, Math.min(dirs.length - 1, Number.isInteger(look.pick) ? look.pick : prev?.from === 'auto' && Number.isInteger(prev.pick) ? prev.pick : 0)) : -1
      if (pick >= 0 && typeof look.note === 'string' && look.note.trim() && look.edit === true) dirs[pick].prompt = str(look.note, 600)
      const note = pick >= 0 ? dirs[pick].prompt : str(look.note, 600)
      const sameDir = same && (pick < 0 || prev.pick === pick)
      d.looks = { ...d.looks, [platform]: {
        from: look.from, style: look.from === 'library' ? str(look.style, 80) : '', title: look.from === 'library' ? str(look.title, 60) : '',
        note, ...(dirs.length ? { directions: dirs, pick } : {}),
        confirmed: look.confirmed === true || (sameDir && prev.confirmed && look.confirmed !== false), at: now(),
      } }
      d.updatedAt = now()
      return d
    })
  },
async setPictures(id, platform, count, { asDefault = false } = {}) {
    need(platform === 'xiaohongshu' || platform === 'douyin', 'BAD_PLATFORM', '只有小红书和抖音图文能设图片张数。')
    const n = clampPictures(count)
    need(n === Number(count), 'BAD_COUNT', '图片张数是 1 到 18 张（含封面）。')
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.pictureCounts = { ...(d.pictureCounts || {}), [platform]: n }
      if (asDefault) s.prefs = { ...(s.prefs || {}), pictures: { ...(s.prefs?.pictures || {}), [platform]: n } }
      d.updatedAt = now()
      return { draft: d, count: n, prefs: { pictures: { ...PICTURE_DEFAULT, ...(s.prefs?.pictures || {}) } } }
    })
  },
async setPack(id, platform, pack = {}) {
    need(PACKS[pack.kind], 'BAD_PACK', '包装只能是只剪不包装、字幕花字、整片包装或跟对标。')
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      need(pack.kind !== 'full' || str(pack.styleId, 40), 'NO_STYLE', '整片包装要先选一个母画风。')
      d.packs = { ...d.packs, [platform]: {
        kind: pack.kind, styleId: pack.kind === 'full' ? str(pack.styleId, 40) : '', styleName: pack.kind === 'full' ? str(pack.styleName, 60) : '',
        branchId: pack.kind === 'full' ? str(pack.branchId, 40) : '', branchName: pack.kind === 'full' ? str(pack.branchName, 60) : '',
        orchestrationId: pack.kind === 'full' ? str(pack.orchestrationId, 40) : '', orchestrationName: pack.kind === 'full' ? str(pack.orchestrationName, 60) : '', at: now(),
      } }
      d.updatedAt = now()
      return d
    })
  },
async savePlan(id, platform, input = {}, { final, requireAnalysis = false } = {}) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const prev = d.plans?.[platform]
      const plan = input && (input.shots || input.keep || input.swap) ? cleanPlan({ ...prev, ...input }) : prev
      const reference = d.refs?.[platform]
      const job = d.remake?.[platform]
      need(job?.production?.stage !== 'building', 'BUILD_RUNNING', '制作完成后可以修改分镜。')
      if (final && reference?.video && (requireAnalysis || job?.workflow)) {
        need(job?.analysis?.ready && job.referenceKey === referenceKey(reference), 'NO_REMAKE_ANALYSIS', '先完成当前原片的分析和时间线，再定稿。')
      }
      const singleShot = reference?.kind !== 'images' && reference?.shots?.length === 1
      need(plan && plan.shots.length >= (singleShot ? 1 : 2), 'EMPTY', singleShot ? '复刻方案需要一镜。' : '复刻方案至少要有两镜。')
      const mismatch = final && referencePlanError(plan, reference)
      need(!mismatch, 'REFERENCE_SHOT_MISMATCH', mismatch)
      const at = now()
      d.plans = { ...d.plans, [platform]: { ...plan, final: final === true, at, voiceBasis: planVoiceBasis(d, platform, plan, at, prev) } }
      syncNarration(d, platform)
      d.updatedAt = now()
      return d
    })
  },
async draft(id) {
    return this.load(state => draftById(state, id))
  },
async draftMonitor(id, selectedPlatform) {
    return this.load(state => {
      const draft = draftById(state, id)
      const platform = Object.hasOwn(PLATFORMS, selectedPlatform) ? selectedPlatform : draft.platform
      const project = polledFilmJob(draft, platform)?.project
      return { id, platform, monitor: project ? { project } : null }
    })
  },
async draftView(id) {
    return this.load(state => {
      const d = draftById(state, id)
      const prefs = { pictures: { ...PICTURE_DEFAULT, ...(state.prefs?.pictures || {}) } }
      const { pictureActivity, remakeActivity, ...view } = narrationView(d)
      return { ...view, pictures: { xiaohongshu: pictureCount(d, 'xiaohongshu', state.prefs), douyin: pictureCount(d, 'douyin', state.prefs) }, prefs,
        schedule: state.schedule.filter(x => x.draftId === id).map(x => ({ id: x.id, platform: x.platform, at: x.at })) }
    })
  },
async findDrafts(options) {
    return this.load(state => matchingDrafts(state, options))
  },
async findSummaries(options) {
    return this.load(state => matchingDrafts(state, options).map(draft => draftSummary(draft, state.prefs)))
  },
async summary(id) {
    return this.load(state => draftSummary(draftById(state, id), state.prefs))
  },
async removeDraft(id) {
    return this.update((s) => {
      const at = s.drafts.findIndex((d) => d.id === id)
      need(at >= 0, 'NOT_FOUND', '没有这篇稿子。')
      const [d] = s.drafts.splice(at, 1)
      s.schedule = s.schedule.filter((x) => x.draftId !== id)
      const idea = s.ideas.find((i) => i.id === d.ideaId)
      if (idea && !s.drafts.some((draft) => draft.ideaId === idea.id)) idea.status = 'open'
      return { removed: id }
    })
  },
async setPending(id, pending) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.pending = pending ? { kind: pending.kind === 'video' ? 'video' : 'wechat', studio: pending.studio === 'talking-head' ? 'talking-head' : 'hypit', at: now() } : null
      return d
    })
  },
async noteWechat(id, receipt) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.wechat = { status: str(receipt.status, 30), draftId: str(receipt.draftId, 120), url: str(receipt.url, 300), message: str(receipt.message, 200), at: now() }
      return d
    })
  },
async noteVideo(id, info) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const platform = PLATFORMS[info.platform] && info.platform !== 'wechat' ? info.platform : 'douyin'
      const studio = info.studio === 'talking-head' ? 'talking-head' : 'hypit'
      const way = WAYS[info.way] ? info.way : kindOf(d, platform).way || (studio === 'talking-head' ? 'talk' : 'free')
      const slot = `${platform}:${way}`
      const prev = d.jobs?.[slot]
      const job = { studio, way, project: str(info.project, 600) || (prev?.studio === studio ? prev.project : ''), title: str(info.title, 80), at: now(), ...(info.production === true ? { production: true } : {}) }
      d.jobs = { ...d.jobs, [slot]: job }
      if (platform === 'douyin') d.videoJob = job
      return d
    })
  },
async notePackage(id, pkg) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const key = pkg.key || kindOf(d, pkg.platform).key
      need(BODY_KEYS.includes(key) && platformOfKey(key) === pkg.platform, 'BAD_PLATFORM', '发布包的内容形式不匹配。')
      const v = d.versions[key]?.[d.current[key]]
      d.packages = [{ id: str(pkg.id, 80), platform: pkg.platform, key, form: formOfKey(key), version: pkg.version || (v ? versionMark(v) : ''), directory: str(pkg.directory, 1000), status: str(pkg.status, 30), at: now(), files: Number.isFinite(pkg.files) ? pkg.files : null, missing: Array.isArray(pkg.missing) ? pkg.missing.map((x) => str(x, 40)).slice(0, 8) : [] }, ...d.packages.filter((p) => packageKey(p) !== key)].slice(0, BODY_KEYS.length)
      return d
    })
  }
}

function draftById(state, id) {
  const draft = state.drafts.find(item => item.id === id)
  need(draft, 'NOT_FOUND', '没有这篇稿子。')
  return draft
}

function matchingDrafts(s, { id = '', query = '', limit = 8 } = {}) {
  const all = s.drafts.filter((d) => d.kind !== 'desk' && d.kind !== 'study')
  if (id) return all.filter((d) => d.id === id)
  const q = str(query, 80).toLowerCase().replace(/[《》「」"'\s]/g, '')
  const byTime = [...all].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  if (!q) return byTime.slice(0, limit)
  const title = (d) => [d.title, ...Object.values(d.versions).map((v) => v.at(-1)?.body?.title || '')].join(' ').toLowerCase().replace(/[《》「」"'\s]/g, '')
  // The whole query inside a title first; then every two-character piece of it (Chinese has no spaces).
  const exact = byTime.filter((d) => title(d).includes(q))
  if (exact.length) return exact.slice(0, limit)
  const pieces = q.length < 2 ? [q] : Array.from({ length: q.length - 1 }, (_, i) => q.slice(i, i + 2))
  const scored = byTime.map((d) => { const t = title(d); return [d, pieces.filter((x) => t.includes(x)).length / pieces.length] }).filter(([, n]) => n >= 0.5).sort((a, b) => b[1] - a[1])
  return scored.slice(0, limit).map(([d]) => d)
}

function draftSummary(d, prefs) {
  const versions = []
  for (const key of BODY_KEYS) {
    const list = d.versions[key] || []
    if (!list.length) continue
    const v = list[d.current[key]] || list.at(-1)
    const platform = platformOfKey(key), form = formOfKey(key)
    const kind = kindOf({ ...d, kinds: { ...d.kinds, [platform]: { ...(d.kinds[platform] || {}), form } } }, platform)
    const media = (role) => (d.media || []).filter((m) => m.role === role && m.platform === platform).length
    versions.push({
      key, platform, form, ...(form === 'video' ? { way: kind.way } : {}), version: d.current[key] + 1, title: v.body.title, words: v.words,
      final: Boolean(d.finals?.[key] && d.finals[key].version === versionMark(v)),
      ...(form === 'note' ? { pages: v.body.pages.length, pictures: pictureCount(d, platform, prefs), picturesMade: media('page'), look: d.looks?.[platform] ? { from: d.looks[platform].from, confirmed: d.looks[platform].confirmed === true } : null } : {}),
      ...(form === 'video' ? { lines: v.body.shots.length } : {}),
      ...(form === 'article' ? { cover: media('cover') > 0, saved: d.wechat?.status === 'draft' } : {}),
      exported: (d.packages || []).some((p) => p.platform === platform && packageKey(p) === key),
    })
  }
  return { draftId: d.id, title: d.title, platform: d.platform, source: d.source ? { title: d.source.title, sources: (d.source.sources || []).filter((x) => x.url).map((x) => ({ platform: x.platform, title: x.title, url: x.url })).slice(0, 3) } : d.link ? { link: d.link } : null, versions, updatedAt: d.updatedAt }
}
