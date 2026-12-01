/**
 * 一篇稿在每个平台上按形式保存。视频的内部制作路径由对话根据用户需求选用。
 *
 *   形式 form     note 图文 | video 视频 | article 长文（只有公众号）
 *   做法 way      talk 实录剪辑（真人出镜/录屏） | animation 讲解动画（不出镜） | clone 一比一复刻（只有视频）
 *                 旧稿的 free（不出镜成片）照常显示、导出
 *
 * 每种组合是一条有顺序的流程；「定稿」是一道闸，没定稿后面的步骤不解锁。
 * Pure functions: the store keeps the data, the page and the assistant read
 * the same answers from here.
 */

export const FORMS = { note: '图文', video: '视频', article: '长文' }
export const WAYS = { talk: '实录剪辑', animation: '讲解动画', clone: '一比一复刻', free: '不出镜成片' }
/** Current production tools use these paths. Older free drafts still resolve. */
export const NEW_WAYS = ['talk', 'animation', 'clone']
export const WAY_HINT = {
  talk: '真人出镜或录屏：逐句删句出粗剪，需要时交给剪辑 Agent 精剪',
  animation: '不出镜讲解动画：一段配音配竖屏风格动画，先审 3 张静帧再渲染',
  clone: '学原片的结构；画面用你的素材，缺的再生成',
  free: '旧版不出镜成片（只读保留）',
}

/**
 * How many pictures a 图文 post has, cover included. Each platform has its own default (the user
 * can change it); one draft can override it. Copy, picture jobs, preview and package all read this.
 */
export const PICTURE_DEFAULT = { xiaohongshu: 5, douyin: 4 }
export const PICTURE_MIN = 1
export const PICTURE_MAX = 18
export const clampPictures = (n) => Math.max(PICTURE_MIN, Math.min(PICTURE_MAX, Math.round(Number(n)) || 0))
export function pictureCount(draft, platform, prefs) {
  const own = draft?.pictureCounts?.[platform]
  if (Number.isFinite(own) && own >= PICTURE_MIN) return clampPictures(own)
  const def = prefs?.pictures?.[platform]
  return clampPictures(Number.isFinite(def) ? def : PICTURE_DEFAULT[platform] || 5)
}
export const DEFAULT_FORM = { douyin: 'video', xiaohongshu: 'note', wechat: 'article' }
export const FORMS_OF = { douyin: ['note', 'video'], xiaohongshu: ['note', 'video'], wechat: ['article'] }

/** Where each picture style comes from. */
export const LOOKS = { source: '跟对标', library: '风格库', auto: '助手定' }

/**
 * How each shot of a remake gets its picture. Hypit tells these apart when it
 * reads the original; the plan shows them so the user knows what will be
 * drawn, what will be generated (and paid for), and what they must supply.
 */
export const SHOT_SOURCES = {
  code: { label: '代码绘制', note: '字幕、图表、动效，由 Hypit 用代码画，不花生成费用' },
  image: { label: 'AI 生成图片', note: '静态画面，生图一张' },
  video: { label: 'AI 生成视频', note: '会动的画面，生视频一段，最贵' },
  upload: { label: '本地素材', note: '你自己的实拍或产品图，需要上传' },
}

const str = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '')

/** Keep subsecond cuts visible in the reference strip, captions and shot table. */
export function referenceTime(seconds) {
  const ticks = Number.isFinite(seconds) ? Math.round(Math.max(0, seconds) * 100) : 0
  return `${Math.floor(ticks / 6000)}:${String(Math.floor(ticks / 100) % 60).padStart(2, '0')}.${String(ticks % 100).padStart(2, '0')}`
}

/** Older saved references with no transcript have no evidence about whether anyone spoke. */
export function referenceNarration(ref) {
  if (ref?.transcript?.some((line) => line.text?.trim())) return { status: 'ready', label: '已提取音频并识别旁白，逐字稿可能有错字' }
  if (ref?.narrationStatus === 'no-audio') return { status: 'no-audio', label: '原片没有音轨' }
  if (ref?.narrationStatus === 'no-speech') return { status: 'no-speech', label: '已提取音频，未识别到旁白' }
  if (ref?.narrationStatus === 'failed') return { status: 'failed', label: ref.narrationReason || '未能完成旁白识别' }
  return { status: 'unknown', label: '没有可用逐字稿，旁白情况未确认' }
}

/** The form and way a draft uses on one platform, with defaults filled in. */
export function kindOf(draft, platform) {
  const k = draft?.kinds?.[platform] || {}
  const form = FORMS_OF[platform]?.includes(k.form) ? k.form : DEFAULT_FORM[platform]
  const way = form === 'video' ? (WAYS[k.way] ? k.way : suggestWay(draft)) : ''
  return { form, way, key: bodyKey(platform, form) }
}

/**
 * Versions are kept per platform and form: 抖音图文 and 抖音视频 are two drafts of one topic.
 * A platform's usual form keeps the platform's own name as its key (so drafts made before
 * forms existed read unchanged); the other form gets a suffix.
 */
export function bodyKey(platform, form) {
  if (platform === 'wechat' || form === DEFAULT_FORM[platform]) return platform
  return `${platform}:${form === 'note' ? 'note' : 'video'}`
}

/** Older exports belonged to the platform's original form. */
export function packageKey(pkg) {
  return pkg.key || bodyKey(pkg.platform, pkg.form || DEFAULT_FORM[pkg.platform])
}
export const BODY_KEYS = ['douyin', 'douyin:note', 'xiaohongshu', 'xiaohongshu:video', 'wechat']
export const platformOfKey = (key) => key.split(':')[0]
export const formOfKey = (key) => (key.includes(':') ? key.split(':')[1] : DEFAULT_FORM[key])

/**
 * A handed-over video belongs to the way it was made: a talking-head clip is not a remake's
 * Hypit project. Switching the way on a platform shows that way's own job and film (or none).
 */
export const studioOf = (way) => (way === 'talk' ? 'talking-head' : 'hypit')
export function jobOf(draft, platform) {
  const { form, way } = kindOf(draft, platform)
  if (form !== 'video') return null
  const j = draft?.jobs?.[`${platform}:${way}`] || draft?.jobs?.[platform] || null
  if (!j || j.studio !== studioOf(way) || (j.way && j.way !== way)) return null
  const analysis = draft.remake?.[platform]
  // Older releases recorded the planning project as a production job.
  if (way === 'clone' && j.project && j.project === analysis?.project && !j.production
      && j.at <= analysis.at && !filmOf(draft, platform)) return null
  return j
}
export function filmOf(draft, platform) {
  const { form, way } = kindOf(draft, platform)
  if (form !== 'video') return null
  const f = draft?.videos?.[`${platform}:${way}`] || draft?.videos?.[platform] || (platform === 'douyin' ? draft?.video : null) || null
  if (!f) return null
  if (f.way) return f.way === way ? f : null
  // A film from before ways existed: it belongs to whichever job produced it.
  const j = draft?.jobs?.[platform]
  return !j || j.studio === studioOf(way) ? f : null
}

/** Managed remakes deliver their own reviewed film. Only legacy video jobs need a latest-film poll. */
export function polledFilmJob(draft, platform, hasRemakeResult = false) {
  if (kindOf(draft, platform).way === 'clone' && draft?.refs?.[platform]?.video &&
      (draft.remake?.[platform]?.workflow || hasRemakeResult)) return null
  return jobOf(draft, platform)
}

export function videoMonitorItems(draft, platform, reference) {
  const media = (draft.media || []).filter(item => item.platform === platform && item.path)
  const film = filmOf(draft, platform)
  const take = latestVideoTake(draft, platform)
  const history = media.filter(item => item.role === 'video' && item.path !== film?.path)
    .sort((a, b) => (b.at || '').localeCompare(a.at || ''))
  return [
    film?.path && { id: 'film', label: '成片', path: film.path },
    reference?.video && { id: 'reference', label: '参考原片', path: reference.video },
    take && { id: 'take', label: '本人录制', path: take.path, mediaId: take.id },
    ...history.map((item, index) => ({ id: item.id, label: history.length === 1 ? '历史成片' : `历史成片 ${index + 1}`, path: item.path })),
  ].filter(Boolean)
}

export function latestVideoTake(draft, platform) {
  return (draft.media || []).filter(item => item.role === 'take' && item.platform === platform && item.path)
    .sort((a, b) => (b.at || '').localeCompare(a.at || ''))[0]
}

/**
 * What a platform's package needs, what it has, and whether the copy on disk is behind.
 *   missing  things the post needs that the draft does not have yet (it can still be exported, as a draft package)
 *   stale    the draft changed after the package was made (new version, new picture, film arrived)
 */
export function packageState(draft, platform) {
  const { form, way, key } = kindOf(draft, platform)
  const v = draft.versions?.[key]?.[draft.current?.[key]]
  const media = (role) => (draft.media || []).filter((m) => m.role === role && m.platform === platform)
  const missing = []
  if (!v) missing.push('文案')
  if (platform === 'wechat') { if (!media('cover').length) missing.push('头图') }
  else if (form === 'note') {
    const pages = v?.body?.pages?.length || 0
    const have = media('page').length
    if (pages && have < pages) missing.push(`配图（${have}/${pages} 页）`)
  } else {
    if (!filmOf(draft, platform)) missing.push(way === 'talk' ? '成片（录好的口播还没剪出来）' : '成片')
    if (!media('cover').length) missing.push('封面')
  }
  const pkg = (draft.packages || []).find((p) => p.platform === platform && packageKey(p) === key) || null
  // Anything that would change the package after it was made.
  const changed = [v?.at, ...(draft.media || []).filter((m) => m.platform === platform && m.role !== 'take' && m.role !== 'asset' && m.role !== 'lookref').map((m) => m.at)].filter(Boolean).sort().at(-1) || ''
  const stale = Boolean(pkg && ((changed && pkg.at && changed > pkg.at) || (pkg.version && (!v || pkg.version !== versionMark(v)))))
  return { missing, complete: missing.length === 0, pkg, stale, form }
}

/** What the radar's topic card says about the original, if anything. */
export function originOf(draft) {
  // The source with a link wins: the link is what the assistant and the video workbench open.
  const all = draft?.source?.sources || []
  const s = all.find((x) => x.url && (x.form || x.spoken !== undefined)) || all.find((x) => x.url) || all.find((x) => x.form || x.spoken !== undefined) || all[0]
  if (!s) {
    // A draft from a link the user wrote down: that link is the original, whole.
    if (draft?.link) return { platform: /xiaohongshu|xhslink/.test(draft.link) ? 'xiaohongshu' : /douyin/.test(draft.link) ? 'douyin' : /weixin|mp\.qq/.test(draft.link) ? 'wechat' : '', form: '', spoken: false, url: draft.link, title: draft.title, author: '' }
    return null
  }
  return { platform: s.platform, form: s.form === 'image' ? 'note' : s.form === 'video' || s.platform === 'douyin' ? 'video' : '', spoken: s.spoken === true, url: s.url, title: s.title, author: s.author }
}

/** The way to start from: a spoken original suggests 实录剪辑, any other video original a remake. */
export function suggestWay(draft) {
  const o = originOf(draft)
  if (!o || o.form !== 'video') return 'talk'
  return o.spoken ? 'talk' : 'clone'
}
/** The form to start from on a platform: follow the original when it is from the same platform. */
export function suggestForm(draft, platform) {
  // 抖音的图文是按视频放的（翻页 + 配乐）：做抖音一律按视频来，成稿页才有片子可看、有声音。
  if (platform === 'douyin') return 'video'
  const o = originOf(draft)
  if (o && o.platform === platform && o.form && FORMS_OF[platform].includes(o.form)) return o.form
  return DEFAULT_FORM[platform]
}

/* ───────────── steps ───────────── */

/**
 * The ordered steps of one flow. Each step: { id, title, state, detail, gate }
 *   state  done | now | locked     gate  the step that must be done first
 */
export function stepsOf(draft, platform) {
  const { form, way, key } = kindOf(draft, platform)
  const v = draft.versions?.[key]?.[draft.current?.[key]]
  const final = isVersionFinal(draft, key)
  const media = (role) => (draft.media || []).filter((m) => m.role === role && m.platform === platform)
  const look = draft.looks?.[platform]
  const plan = draft.plans?.[platform]
  const film = filmOf(draft, platform)
  const job = jobOf(draft, platform)
  const ship = packageState(draft, platform)
  const shipped = Boolean(ship.pkg) && !ship.stale && ship.complete
  const pages = v?.body?.pages?.length || 0
  const list = []
  const add = (id, title, done, detail) => list.push({ id, title, done: Boolean(done), detail })

  if (form === 'article') {
    add('copy', '文案', v, v ? `${v.words} 字` : '还没有公众号版')
    add('theme', '排版风格', true, '')
    add('cover', '头图', media('cover').length, '21:9')
    add('inline', '正文配图', media('inline').length, '')
    add('ship', '存草稿', draft.wechat?.status === 'draft', '')
  } else if (form === 'note') {
    add('copy', '文案', final, v ? `标题 ${[...v.body.title].length} 字 · 正文 ${[...(v.body.body || '')].length} 字 · ${pages} 页` : '还没有图文版')
    add('look', '画风', look?.confirmed, look ? lookLabel(look) : '三种来源，先出一张封面确认')
    add('pages', '封面和配图', pages > 0 && media('page').length >= pages, `${media('page').length} / ${pages} 页 · 3:4 · 第一张是封面`)
    add('ship', '发布包', shipped, '')
  } else if (way === 'talk') {
    add('copy', '口播稿', final, v ? talkStats(v.body) : '还没有口播稿')
    add('record', '录制与上传', job?.project, job?.project ? '已交给视频工作台' : '照稿录一段，把视频拖进来')
    add('cut', '剪辑', film, film ? '成片已回到这里' : job?.project ? '视频工作台正在处理' : '上传后逐句删句出粗剪，需要时可精剪')
    add('cover', '封面', media('cover').length, '3:4')
    add('ship', '发布包', shipped, '')
  } else if (way === 'animation') {
    add('copy', '口播稿', final, v ? talkStats(v.body) : '还没有口播稿')
    add('make', '讲解动画', film, film ? '成片已回到这里' : '配音 → 选竖屏风格 → 审 3 张静帧 → 渲染验片')
    add('cover', '封面', media('cover').length, '3:4')
    add('ship', '发布包', shipped, '')
  } else if (way === 'clone') {
    const o = originOf(draft)
    const ref = draft.refs?.[platform]
    add('origin', '原片', Boolean(o?.url || ref), ref ? `已上传参考视频 · ${ref.shots.length} 镜` : o ? `${o.author || ''} · 可以上传参考视频逐帧拆` : '上传你自己保存的参考视频')
    add('plan', '复刻方案', plan?.final, plan ? planStats(plan) : '定下保留什么、换掉什么，再对着原片改每一镜')
    add('make', '制作', film, film ? '成片已回到这里' : job?.project ? 'Hypit 项目已建好' : '脚本 → 检查 → 报价确认 → 出片')
    add('cover', '封面', media('cover').length, '3:4')
    add('ship', '发布包', shipped, '')
  } else {
    add('copy', '脚本与分镜', final, v ? talkStats(v.body) : '还没有脚本')
    add('look', '画风与配音', look?.confirmed, look ? lookLabel(look) : '画风三选；配音走声音工作台')
    add('make', '制作', film, film ? '成片已回到这里' : job?.project ? 'Hypit 项目已建好' : '脚本 → 检查 → 报价确认 → 出片')
    add('cover', '封面', media('cover').length, '3:4')
    add('ship', '发布包', shipped, '')
  }
  // The first step not done is where the user is; everything after a gate that is not done is locked.
  const gate = GATES[form === 'article' ? 'article' : form === 'note' ? 'note' : way]
  let open = true
  let nowSet = false
  return list.map((s) => {
    const state = s.done ? 'done' : open && !nowSet ? 'now' : open ? 'open' : 'locked'
    if (!s.done && !nowSet && open) nowSet = true
    if (gate.includes(s.id) && !s.done) open = false
    return { ...s, state }
  })
}
/**
 * Pictures wait for the copy: no pictures before 定稿, and before the look is confirmed
 * only one sample (the cover) so a whole set is never made in the wrong style.
 */
export function pictureGate(draft, platform, role, slots) {
  if (platform === 'wechat') return
  const fail = (code, message) => { throw Object.assign(new Error(message), { code }) }
  const steps = stepsOf(draft, platform)
  const copy = steps.find((s) => s.id === 'copy')
  if (copy && !copy.done) fail('NOT_FINAL', '文案还没定稿。请在对话中确认后再出图。')
  const look = steps.find((s) => s.id === 'look')
  const first = role === 'cover' || (slots.length === 1 && slots[0] === 0)
  if (look && !look.done && !first) fail('LOOK_FIRST', '先只出一张封面，请用户在对话中确认画风，再做其余的图。')
}

/** Steps that hold back everything after them until done. */
const GATES = { article: ['copy'], note: ['copy', 'look'], talk: ['copy'], animation: ['copy'], clone: ['origin', 'plan'], free: ['copy', 'look'] }

export const versionMark = (v) => `${v.at}#${v.words}`

/**
 * 旁白那一行的说明：采用的这版台词改过了，就说「文案已更新，待重新配音」；
 * 不是当前采用的旧版只说明文案已更新。对得上的还是原来的音色与时长。
 */
export function narrationNote(item, current) {
  const adopted = Boolean(item?.file && current?.file && item.file === current.file)
  if (item?.stale) return adopted ? '文案已更新，待重新配音' : '文案已更新'
  return item?.label || ''
}
export const editVersionToken = (v) => v ? JSON.stringify([v.at, v.body]) : ''
export function isVersionFinal(draft, key) {
  const version = draft.versions?.[key]?.[draft.current?.[key]]
  return Boolean(version && draft.finals?.[key]?.version === versionMark(version))
}

export function lookLabel(look) {
  if (!look) return ''
  const from = look.from === 'source' ? '跟对标' : look.from === 'library' ? (look.title || look.style || '风格库') : '助手定'
  return `${from}${look.confirmed ? ' · 封面已确认' : ' · 先出一张封面看看'}`
}

/** 口播稿的字数、预计时长和钩子。中文口播约每秒 4.5 字。 */
export function talkStats(body) {
  const lines = (body.shots || []).map((s) => s.line).filter(Boolean)
  const chars = [...lines.join('').replace(/\s/g, '')].length
  const hook = [...(lines[0] || '').replace(/\s/g, '')].length
  return `${chars} 字 · 约 ${Math.max(1, Math.round(chars / 4.5))} 秒 · 钩子 ${hook} 字${hook > 16 ? '，3 秒内说不完' : ''}`
}
export function talkSeconds(body) {
  const chars = [...(body.shots || []).map((s) => s.line).join('').replace(/\s/g, '')].length
  return Math.max(1, Math.round(chars / 4.5))
}

/* ───────────── 复刻方案 ───────────── */

/** What a remake always replaces; these cannot be moved to "keep". */
export const ALWAYS_SWAP = ['全部台词，一句不搬', '全部画面，不用原片任何一帧']

/**
 * A remake plan: what stays, what changes, and for every shot where its picture comes from.
 * With an uploaded reference it is one shot for one shot of the original (1:1).
 *   shots[]: { time, ref, theirs, mine, line, source: code|image|video|upload, asset, prompt, note }
 *   ref     which shot of the uploaded reference this one remakes (0-based), when known
 *   prompt  the preset generation prompt for this shot's picture; editable, used for AI pictures
 */
export function cleanPlan(input = {}) {
  const lines = (v, n) => (Array.isArray(v) ? v : []).map((x) => str(x, 120)).filter(Boolean).slice(0, n)
  const shots = (Array.isArray(input.shots) ? input.shots : []).slice(0, 40).map((s) => ({
    time: str(s?.time, 20),
    ...(Number.isInteger(s?.ref) && s.ref >= 0 && s.ref < 40 ? { ref: s.ref } : {}),
    theirs: str(s?.theirs, 240),
    mine: str(s?.mine, 240),
    line: str(s?.line, 300),
    source: SHOT_SOURCES[s?.source] ? s.source : 'image',
    ...(s?.gap === true ? { gap: true } : {}),
    asset: str(s?.asset, 120),
    prompt: str(s?.prompt, 600),
    note: str(s?.note, 160),
  })).filter((s) => s.mine || s.line)
  return {
    keep: lines(input.keep, 8),
    swap: [...ALWAYS_SWAP, ...lines(input.swap, 8).filter((x) => !ALWAYS_SWAP.includes(x))].slice(0, 10),
    shots,
    seconds: Math.max(0, Math.min(600, Math.round((Number(input.seconds) || 0) * 1000) / 1000)),
    note: str(input.note, 300),
  }
}

/** A reference video fixes the number and order of shots for a 1:1 remake. */
export function referencePlanError(plan, reference) {
  const count = reference?.kind !== 'images' && reference?.shots?.length
  if (!count) return ''
  const shots = plan?.shots || []
  if (shots.length !== count) return `原片 ${count} 镜，方案 ${shots.length} 镜。请让 Hypit 按原片镜头数重写。`
  return shots.every((shot, i) => shot.ref === i) ? '' : '方案没有按顺序对应原片每一镜。请让 Hypit 重写。'
}

/** How many shots of each kind, what must be uploaded, and how many generations will be paid for. */
export function planNeeds(plan, uploads = []) {
  const count = { code: 0, image: 0, video: 0, upload: 0 }
  for (const s of plan?.shots || []) count[s.source] += 1
  const have = new Set(uploads.map((m) => m.slot))
  const missing = (plan?.shots || []).map((s, i) => ({ ...s, i })).filter((s) => s.gap === true || (s.source === 'upload' && !have.has(s.i)))
  return { count, paid: count.image + count.video, missing, ready: missing.length === 0 }
}
export function planStats(plan) {
  const n = planNeeds(plan)
  const parts = Object.entries(n.count).filter(([, c]) => c).map(([k, c]) => `${SHOT_SOURCES[k].label} ${c}`)
  return `${plan.shots.length} 镜 · ${parts.join(' · ')}${plan.final ? '' : ' · 还没定稿'}`
}

/** The brief a Hypit project is created from: the plan in the words Hypit's own skill uses. */
export function hypitBrief({ title, platform, seconds, plan, body, look, origin, uploads = [], reference = null }) {
  const out = [`# ${title}`, '', `平台：${platform}，竖屏 9:16，约 ${seconds} 秒。`, '']
  if (reference) {
    out.push('## 参考原片（用户自己上传）', '',
      `- 原片：\`references/${reference.file}\`（${Math.round(reference.duration)} 秒，${reference.shots.length} 镜）`,
      '- 每一镜一张画面：`references/frames/NN.jpg`；每镜的时间和口播：`references/分镜.md`',
      '- 这是 1:1 复刻：按 Hypit 技能的克隆流程，先把原片当证据做 Analysis 和 Timeline，弄清每一次切镜、画面、出字和声音在回应什么，再按下面的分镜一镜对一镜重做。',
      '- 原片只作证据：成片的台词和画面全部重做，不使用原片的任何画面或声音。', '')
  }
  if (origin?.url) out.push('## 对标原片', '', `${origin.title || ''}（${origin.author || ''}）`, origin.url, '原片只作结构参考：成片的台词和画面全部重做，不使用原片的任何画面或声音。', '')
  if (plan) {
    out.push('## 保留', '', ...plan.keep.map((x) => `- ${x}`), '', '## 换掉', '', ...plan.swap.map((x) => `- ${x}`), '', '## 分镜', '')
    plan.shots.forEach((s, i) => {
      const up = uploads.find((m) => m.slot === i)
      const ref = Number.isInteger(s.ref) ? `｜对应原片第 ${s.ref + 1} 镜（references/frames/${String(s.ref).padStart(2, '0')}.jpg）` : ''
      const made = up ? `（素材：${up.path}${up.source?.startsWith('AI') ? '，AI 生图' : ''}）` : `（待上传：${s.asset || '本地素材'}）`
      out.push(`${i + 1}. ${s.time}${ref}｜画面：${s.mine || '—'}｜口播：${s.line || '—'}｜来源：${SHOT_SOURCES[s.source].label}${s.source === 'upload' ? made : ''}${s.prompt && s.source !== 'code' ? `｜生成提示词：${s.prompt}` : ''}${s.note ? `｜${s.note}` : ''}`)
    })
    const n = planNeeds(plan, uploads)
    out.push('', '## 制作方式', '', `代码绘制 ${n.count.code} 镜、AI 生成图片 ${n.count.image} 镜、AI 生成视频 ${n.count.video} 镜、本地素材 ${n.count.upload} 镜。`, '代码绘制的镜头用项目组件完成；生成类镜头先报价，等确认后再提交。')
  } else if (body?.shots) {
    out.push('## 分镜', '', ...body.shots.map((s, i) => `${i + 1}. ${s.time || ''} ${s.frame || ''}｜画面：${s.visual || '—'}｜口播：${s.line}`))
  }
  if (look) out.push('', '## 画风', '', look.from === 'library' ? `用生图工作台风格库里的「${look.title || look.style}」。` : look.from === 'source' ? '跟对标原片的配色、构图和字体气质，不复制内容。' : `助手定：${look.note || '按内容选择'}`)
  return out.join('\n')
}

/* ───────────── 对稿 ───────────── */

/**
 * Compare what was said (recognised sentences) with the final script.
 *   missed  script lines nobody said (wholly, or the part of a line that was left out)
 *   slips   said, but worded differently
 *   extra   spoken sentences that are not in the script
 *
 * A recogniser cuts speech where the speaker breathes, not where the script
 * has a full stop: one script line is often several recognised sentences. So
 * the whole recording is laid out against the whole script, in order, and
 * every recognised sentence goes to the one script line it serves best.
 */
export function compareTalk(script, spoken) {
  const norm = (t) => String(t || '').replace(/[\s，。！？、,.!?：:；;"'“”‘’（）()…—-]/g, '')
  const lines = script.map((raw, index) => ({ raw, index, n: norm(raw) })).filter((l) => l.n)
  const said = spoken.map((s, i) => ({ ...s, i, n: norm(s.text) })).filter((s) => s.n)
  const result = { missed: [], slips: [], extra: [], matched: 0 }
  if (!lines.length) return result
  // score(a, b, k): how well sentences a..b-1 together say line k. Best split of the recording
  // into runs, one run (possibly empty) per line, with leftover sentences allowed between runs.
  const N = said.length, K = lines.length
  const runScore = (a, b, k) => (b > a ? overlap(lines[k].n, said.slice(a, b).map((s) => s.n).join('')) : 0)
  // best[k][a]: best total for lines k.. using sentences a..; pick[k][a] = [start, end) of line k's run
  const best = Array.from({ length: K + 1 }, () => new Array(N + 1).fill(0))
  const pick = Array.from({ length: K }, () => new Array(N + 1).fill(null))
  for (let k = K - 1; k >= 0; k--) {
    for (let a = N; a >= 0; a--) {
      let top = best[k + 1][a], choice = null // line k not said at all
      if (a < N && best[k][a + 1] > top) { top = best[k][a + 1]; choice = 'skip' } // sentence a belongs to no line
      for (let b = a + 1; b <= Math.min(N, a + 8); b++) {
        const text = said.slice(a, b).map((x) => x.n).join('')
        if (text.length > lines[k].n.length * 1.8) break
        // What was heard must be mostly this line (precision); a line said only in part still counts.
        const common = covered(text, lines[k].n) * text.length
        if (common / text.length < 0.5 || common / lines[k].n.length < 0.15) continue
        const sc = common / Math.max(text.length, lines[k].n.length)
        const total = sc + best[k + 1][b]
        if (total > top + 1e-9) { top = total; choice = [a, b] }
      }
      best[k][a] = top
      pick[k][a] = choice
    }
  }
  const used = new Set()
  let a = 0
  for (let k = 0; k < K; k++) {
    let choice = pick[k][a]
    while (choice === 'skip') { a += 1; choice = pick[k][a] }
    if (!choice) { result.missed.push({ line: lines[k].raw, index: lines[k].index }); continue }
    const [from, to] = choice
    for (let x = from; x < to; x++) used.add(x)
    const heard = said.slice(from, to)
    const score = runScore(from, to, k)
    result.matched += 1
    a = to
    if (score >= 0.86) continue
    // Said, but not the same: was a part left out, or was it worded differently?
    const got = heard.map((s) => s.n).join('')
    const gaps = lines[k].raw.split(/(?<=[，。！？；,!?;])/).map((x) => x.trim()).filter((x) => norm(x).length >= 4).filter((x) => covered(norm(x), got) < 0.5)
    if (gaps.length && gaps.join('').length < lines[k].raw.length * 0.8) result.missed.push({ line: gaps.join(''), index: lines[k].index, part: true, of: lines[k].raw })
    else result.slips.push({ line: lines[k].raw, index: lines[k].index, said: heard.map((s) => s.text).join(''), at: heard[0].start })
  }
  said.forEach((s, x) => { if (!used.has(x) && s.n.length >= 4) result.extra.push({ said: s.text, at: s.start, index: s.i }) })
  return result
}
/** How much of `part` appears, in order, inside `text` (0–1). */
function covered(part, text) {
  const A = [...part], B = [...text]
  if (!A.length) return 1
  let prev = new Array(B.length + 1).fill(0)
  for (let i = 1; i <= A.length; i++) {
    const cur = [0]
    for (let j = 1; j <= B.length; j++) cur[j] = A[i - 1] === B[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    prev = cur
  }
  return prev[B.length] / A.length
}
/** Share of characters in common, order-aware (longest common subsequence over the shorter). */
function overlap(a, b) {
  const A = [...a], B = [...b]
  if (!A.length || !B.length) return 0
  let prev = new Array(B.length + 1).fill(0)
  for (let i = 1; i <= A.length; i++) {
    const cur = [0]
    for (let j = 1; j <= B.length; j++) cur[j] = A[i - 1] === B[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    prev = cur
  }
  return prev[B.length] / Math.max(A.length, B.length)
}
