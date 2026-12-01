/**
 * 技能优先（插件规划/对话驱动重构/开发契约.md）：自媒体工作台的小功能，每个是一个对话工具。
 *
 *   desk_draft     开稿、找稿、读稿；加平台版本；定稿；定图文张数
 *   desk_look      定画风：来源、给方向、选方向、确认
 *   desk_pictures  按稿子出图（走生图工作台）；画风没确认只出第一张
 *   desk_origin    获取原素材；读原帖；小红书链接换新
 *   desk_export    导出发布包；公众号排版；存公众号草稿（要确认）
 *
 * They are registered on every conversation, so a draft can be made from an ordinary chat, the
 * video workbench or the voice workbench as well as from the desk. A tool finds its draft by
 * `draftId`, an unambiguous title, or the draft that owns the conversation.
 */
import { withResponseCard } from './response-card.js'
import { FORMS, FORMS_OF, LOOKS, NEW_WAYS, PICTURE_DEFAULT, WAYS, bodyKey, kindOf, pictureGate } from './flow.js'
import { PLATFORMS } from './desk.js'
import { THEMES } from './publish/themes.js'
import { isXhsShortLink, xhsNoteId } from './xhs-links.js'
import { draftSourceLink } from './source-link.js'
import { resolveUserFile } from './user-file.js'
import { latestUserMessage } from './native-original.js'

export const SKILL_TOOL_NAMES = ['desk_draft', 'desk_look', 'desk_pictures', 'desk_origin', 'desk_export']

const out = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value ?? '') }] }
const str = (description, required = false) => ({ type: 'string', description, ...(required ? { required: true } : {}) })
const fail = (code, message) => Object.assign(new Error(message), { code })
const need = (ok, code, message) => { if (!ok) throw fail(code, message) }

/**
 * 对话里给的文件：附件 id（`sha256:…`）或本机路径都可以，读到内容为止；不超过 20 MB。
 * 用户发到对话里的文件只有 id、没有路径，这里统一解析成本机文件。
 */
async function readLocal(file, resolveFile = (ref) => resolveUserFile(ref)) {
  const { readFile } = await import('node:fs/promises')
  const found = await resolveFile(file)
  need(found.bytes <= 20 * 1024 * 1024, 'TOO_LARGE', '图片超过 20 MB。')
  return readFile(found.path)
}

/**
 * @param defineTool   DSH's tool factory
 * @param desk         the DeskStore
 * @param draftIdFor   (exec) => the draft a conversation belongs to ('' elsewhere)
 * @param produce      { make, export, styles, origin, refreshLink, wechat } from the host
 */
export function createSkillTools({ defineTool, desk, draftIdFor, bind, produce, resolveFile }) {
  /** 用户给的文件：附件 id 和本机路径都认。 */
  const fileOf = resolveFile || ((ref) => resolveUserFile(ref))
  const make = (name, description, parameters, run) => defineTool({
    name, description, parameters, output: out,
    async execute(args, exec) {
      try {
        const result = await run(args || {}, exec)
        if (result?.show?.id && result.show.part) await desk.noteShow(result.show.id, result.show.part)
        return JSON.stringify(withResponseCard(name, args || {}, result))
      }
      catch (e) { return JSON.stringify(withResponseCard(name, args || {}, { error: { code: e.code || 'FAILED', message: e.message || '没有完成。' } })) }
    },
  })

  async function target(args, exec, { create = false } = {}) {
    if (args.draftId) return { id: args.draftId }
    if (args.title) {
      const hit = await desk.findDrafts({ query: args.title, limit: 2 })
      need(hit.length, 'NO_DRAFT', `没找到标题里有「${args.title}」的稿子。请先找稿或确认标题，不会改动其他稿件。`)
      need(hit.length === 1, 'AMBIGUOUS_DRAFT', `有多篇稿子匹配「${args.title}」：${hit.map((d) => `「${d.title}」（${d.id}）`).join('、')}。请用 desk_draft find 查看并选定 draftId。`)
      return { id: hit[0].id }
    }
    const bound = draftIdFor(exec)
    if (bound || create) return { id: bound || '' }
    need(false, 'NO_DRAFT', '这段对话还没有绑稿。请用户在选题箱点「写这篇」，或指明稿子的标题（会先核对再改），也可以在对话里说清楚要新开一篇。')
  }
  const platformOf = (args, d) => (PLATFORMS[args.platform] ? args.platform : d.platform)

  return [
    make('desk_draft', [
      '自媒体工作台的稿子。一个选题一篇稿，下面挂各平台的版本：抖音、小红书各有图文（note）和视频（video），公众号是长文（article）。任何对话里都能用；这段对话还没绑稿时，要说清稿子的标题或 draftId，或者请用户在选题箱点「写这篇」。',
      'new：用户明确要开始制作一件新作品或新建项目时开稿（title 必填）。只发附件、问问题、讨论选题或只要报价时无需开稿。已有稿件内默认继续同一项目，用户明确另开时用 new。find：按标题找或列最近的。get：读已有稿件进度。',
      'version：给这篇加或切到一个平台版本（platform 必填；抖音、小红书填 form；只有已判断制作路径时才填 way）。',
      'history：查看指定平台和形式的历史。undo / redo：真正撤回或重做一版，不新增版本；不要用 desk_write 重存旧文字来模拟撤回。form 省略时使用该平台当前形式。',
      'pictures：定图文张数（count，含封面，1–18；asDefault=true 同时记成这个平台以后的默认）。',
      'final：记下这一版定稿（final=false 撤掉）。只有用户明确说定了才调用；你不能替用户定稿。',
    ].join(''), {
      op: { ...str('操作', true), enum: ['new', 'find', 'get', 'version', 'history', 'undo', 'redo', 'pictures', 'final'] },
      draftId: str('稿子 ID；省略时用已绑定稿子或唯一匹配的标题'),
      title: str('new：稿子标题（选题）。find：要找的标题里的字'),
      platform: { ...str('平台'), enum: Object.keys(PLATFORMS) },
      form: { ...str('形式：note 图文，video 视频，article 长文（只有公众号）。抖音一律 video：抖音的图文帖也是按视频放的'), enum: Object.keys(FORMS) },
      way: { ...str('视频做法：talk 实录剪辑（真人出镜/录屏），animation 讲解动画（不出镜），clone 一比一复刻'), enum: NEW_WAYS },
      count: { type: 'integer', description: 'pictures：图文张数，含封面' },
      asDefault: { type: 'boolean', description: 'pictures：同时设成这个平台以后的默认张数' },
      final: { type: 'boolean', description: 'final：false＝撤掉定稿' },
    }, async (a, exec) => {
      if (a.op === 'find') {
        const drafts = await desk.findSummaries({ query: a.title || '' })
        return { ok: true, drafts, ...(drafts.length ? {} : { note: a.title ? `没找到标题里有「${a.title}」的稿子。` : '还没有稿子。' }) }
      }
      if (a.op === 'new') {
        const message = latestUserMessage(exec?.agent?.session)
        if (message?.content?.some(block => block.type === 'image' || block.type === 'file')) {
          need(message.content.some(block => block.type === 'text' && block.text?.trim()), 'NEED_PROJECT_INTENT',
            '素材已留在当前对话。等用户说明想做什么，再建项目。')
        }
        need(String(a.title || '').trim(), 'NO_TITLE', '开稿要一个标题（选题）。')
        const platform = PLATFORMS[a.platform] ? a.platform : 'xiaohongshu'
        const creationKey = exec?.callId && exec?.agent?.session?.id
          ? `${exec.agent.session.id}:${exec.callId}` : ''
        const d = await desk.openDraft({ title: a.title, platform, creationKey })
        if (platform !== 'wechat' && (a.form || a.way)) await desk.setKind(d.id, platform, { form: FORMS_OF[platform].includes(a.form) ? a.form : undefined, way: a.way })
        // 在首页对话里开的稿子：这段对话本来就是它的，跟着转过去，别让用户的话留在首页。
        const bound = await bind?.(d.id, exec)
        const next = bound
          ? `告诉用户已开始做《${d.title}》，在当前对话继续。使用该稿件的 ID 可以保存项目成果。`
          : `告诉用户已建立独立项目《${d.title}》，可从工作台左栏打开。后续这项制作明确使用新项目的 ID。`
        return { ok: true, created: true, ...(await desk.summary(d.id)), pictureDefaults: PICTURE_DEFAULT, next, show: { kind: 'draft', id: d.id, part: 'versions' } }
      }
      const t = await target(a, exec)
      const d = await desk.draft(t.id)
      if (a.op === 'get') return { ok: true, ...(await desk.summary(t.id)), show: { kind: 'draft', id: t.id, part: 'versions' } }
      if (a.op === 'version') {
        need(PLATFORMS[a.platform], 'NO_PLATFORM', '加版本要说平台：抖音、小红书或公众号。')
        if (a.platform === 'wechat') { await desk.update((s) => { const x = s.drafts.find((y) => y.id === t.id); x.platform = 'wechat'; x.updatedAt = new Date().toISOString(); return x }); return { ok: true, ...(await desk.summary(t.id)), current: 'wechat', next: '用 desk_write 写公众号长文（markdown）。', show: { kind: 'draft', id: t.id, part: 'versions' } } }
        need(FORMS_OF[a.platform].includes(a.form), 'NO_FORM', `${PLATFORMS[a.platform]}要说形式：图文（note）还是视频（video）。`)
        need(!a.way || (a.form === 'video' && NEW_WAYS.includes(a.way)), 'NO_WAY', '制作路径参数无效，请先根据用户描述判断。')
        const n = await desk.setKind(t.id, a.platform, { form: a.form, way: a.form === 'video' ? a.way : undefined })
        const k = kindOf(n, a.platform)
        return { ok: true, ...(await desk.summary(t.id)), current: k.key, hasCopy: (n.versions[k.key] || []).length > 0,
          next: (n.versions[k.key] || []).length ? '这个版本已经有稿子了，先读当前稿。' : a.form === 'note' ? '用 desk_write 写图文（pages 的页数等于图文张数）。' : '根据用户内容写视频文案。有参考视频时先取证；需要制作时再用对应工作台能力。',
          show: { kind: 'draft', id: t.id, part: 'versions' } }
      }
      const platform = platformOf(a, d)
      if (['history', 'undo', 'redo'].includes(a.op)) {
        need(!a.form || FORMS_OF[platform].includes(a.form), 'BAD_FORM', '这个平台没有这种内容形式。')
        const n = a.op === 'history' ? d : await desk.step(t.id, platform, a.op === 'undo' ? -1 : 1, { form: a.form })
        const key = a.form ? bodyKey(platform, a.form) : kindOf(n, platform).key
        const list = n.versions[key] || [], current = n.current[key]
        const v = list[current]
        return { ok: true, draftId: t.id, platform, key, version: current + 1,
          canUndo: current > 0, canRedo: current + 1 < list.length,
          history: list.map((v, i) => ({ version: i + 1, current: i === current, title: v.body.title, note: v.note, by: v.by, at: v.at })),
          ...(v ? { body: v.body } : {}), show: { kind: 'draft', id: t.id, part: 'copy' } }
      }
      if (a.op === 'pictures') {
        const r = await desk.setPictures(t.id, platform, a.count, { asDefault: a.asDefault === true })
        const k = kindOf(r.draft, platform), v = r.draft.versions[k.key]?.[r.draft.current[k.key]]
        const have = v?.body?.pages?.length || 0
        return { ok: true, draftId: t.id, platform, pictures: r.count, ...(a.asDefault ? { default: r.count } : {}),
          ...(have && have !== r.count ? { next: `现在的文案是 ${have} 页，要按 ${r.count} 张重排：封面不动，${have > r.count ? '把后面的内容合并' : '补齐新增的页'}，用 desk_write 保存。` } : {}),
          show: { kind: 'draft', id: t.id, part: 'count' } }
      }
      // final
      need(a.op === 'final', 'BAD_OP', '不支持这个稿件操作。')
      const n = await desk.setFinal(t.id, platform, a.final !== false)
      const k = kindOf(n, platform)
      return { ok: true, draftId: t.id, platform, final: a.final !== false, version: n.current[k.key] + 1,
        next: a.final === false ? '' : k.form === 'note' ? (n.looks?.[platform] ? '画风已选，先出一张封面（desk_pictures，slots=[0]）。' : '下一步定画风（desk_look）。') : k.form === 'article' ? '下一步头图（desk_pictures，role=cover），再存草稿（desk_export）。' : k.way === 'talk' ? '请用户照稿录一段，把视频发到对话里；在视频工作台用 video_edit 导入并逐句删句出粗剪，需要时继续精剪。' : k.way === 'animation' ? '准备配音后加载 dshdesk-video-animation，先选竖屏画风与 3 张静帧确认，再渲染整段并验片。' : '',
        show: { kind: 'draft', id: t.id, part: 'copy' } }
    }),

    make('desk_look', [
      '图文和封面的画风。任何对话里都能用。',
      'set：记下画风来源——source 跟对标（用户发来的对标图，只学配色、构图、字体气质）/ library 风格库（style 填生图工作台风格的 name，先 styles 查）/ auto 助手定（note 写画风描述）。',
      'styles：列生图工作台风格库。directions：一次给 2–3 个方向（每个有 name、why、colors、prompt），对话里出方向卡，默认用第 1 个。',
      'pick：用第几个方向（pick 从 0 开始）。confirm：用户看过封面说就按这个之后调用，之后才能补齐其余的图。',
    ].join(''), {
      op: { ...str('操作', true), enum: ['set', 'styles', 'directions', 'pick', 'confirm'] },
      draftId: str('稿子 ID；可省略'),
      platform: { ...str('平台：小红书、抖音或公众号'), enum: Object.keys(PLATFORMS) },
      from: { ...str('set：画风来源'), enum: Object.keys(LOOKS) },
      style: str('set：风格库里的风格 name'),
      note: str('set（auto）：画风描述'),
      directions: { type: 'array', description: 'directions：2–3 个方向', items: { type: 'object', additionalProperties: false, properties: {
        name: str('方向名，4–6 个字'), why: str('一句话：为什么适合这篇'), colors: { type: 'array', items: { type: 'string' }, description: '2–4 个主色 #RRGGBB' }, prompt: str('完整的中文画风提示词；不写具体文字内容'),
      } } },
      pick: { type: 'integer', description: 'pick：第几个方向，从 0 开始' },
    }, async (a, exec) => {
      if (a.op === 'styles') { const r = await produce.styles(); return r.available ? { ok: true, styles: r.styles.map((x) => ({ name: x.name, title: x.title, category: x.category, summary: String(x.summary || '').slice(0, 80) })).slice(0, 80) } : { error: { code: 'NO_STYLE_LIBRARY', message: r.reason } } }
      const t = await target(a, exec)
      const d = await desk.draft(t.id)
      const platform = platformOf(a, d)
      const show = { kind: 'draft', id: t.id, part: 'look' }
      if (a.op === 'directions') {
        const n = await desk.setLook(t.id, platform, { from: 'auto', directions: a.directions, pick: 0 })
        const l = n.looks[platform]
        need(l.directions?.length, 'NO_DIRECTIONS', '方向要有 name 和 prompt，给 2–3 个。')
        return { ok: true, draftId: t.id, platform, shown: true, directions: l.directions.map((x) => x.name), using: l.directions[0].name, next: '对话里已出方向卡，默认用第 1 个。用一两句话说清区别，等用户选；确认前只出一张封面。', show }
      }
      const cur = d.looks?.[platform]
      if (a.op === 'pick') {
        need(cur?.directions?.length, 'NO_DIRECTIONS', '还没有给过方向。先用 op=directions。')
        need(Number.isInteger(a.pick) && cur.directions[a.pick], 'BAD_PICK', `方向只有 ${cur.directions.length} 个。`)
        const n = await desk.setLook(t.id, platform, { from: 'auto', pick: a.pick })
        return { ok: true, draftId: t.id, platform, using: n.looks[platform].directions[a.pick].name, next: '换了方向，之前出的封面要重出一张。', show }
      }
      if (a.op === 'confirm') {
        need(cur, 'NO_LOOK', '还没有选画风。')
        const n = await desk.setLook(t.id, platform, { ...cur, confirmed: true })
        return { ok: true, draftId: t.id, platform, confirmed: n.looks[platform].confirmed, next: '可以补齐其余的图了（desk_pictures，省略 slots）。', show }
      }
      let title = '', style = a.style
      if (a.from === 'library') { const r = await produce.styles(); const hit = (r.styles || []).find((x) => x.name === a.style || x.title === a.style); need(hit, 'NO_STYLE', '风格库里没有这个风格。先用 op=styles 看有哪些。'); style = hit.name; title = hit.title }
      const n = await desk.setLook(t.id, platform, { from: a.from, style, title, note: a.note })
      return { ok: true, draftId: t.id, platform, look: { from: n.looks[platform].from, style: n.looks[platform].style, title: n.looks[platform].title }, next: '先只出一张封面（desk_pictures，slots=[0]）。', show }
    }),

    make('desk_pictures', [
      '按稿子出图，实际出图走生图工作台。任何对话里都能用。',
      'role：page 图文逐页（第 0 张是封面）/ cover 视频封面或公众号头图 / inline 公众号正文配图。slots 是位置序号（从 0 开始）；省略＝缺的全部补齐。',
      '规矩：文案定稿后出图；画风没确认时先出第 1 张（slots=[0]），在对话中确认后再补齐。图在后台生成，成稿区用来预览出好的成品。',
      'op=attach：用 image_generate 等方式得到的成品图，带 file（本机路径或对话附件 ID）、role 和 slots=[位置] 放回这篇稿件。不要用 bash 改 desk.json 或往稿件目录里拷文件。',
    ].join(''), {
      op: { ...str('make 出图（默认）/ attach 把做好的图放回稿子'), enum: ['make', 'attach'] },
      draftId: str('稿子 ID；可省略'),
      platform: { ...str('平台'), enum: Object.keys(PLATFORMS) },
      role: { ...str('图片用途'), enum: ['page', 'cover', 'inline'] },
      slots: { type: 'array', items: { type: 'integer' }, description: '位置序号；省略＝缺的全部补齐。attach 时写放到第几张' },
      file: str('attach：做好的图的对话附件 id 或本机路径'),
      note: str('对画面的额外要求'),
    }, async (a, exec) => {
      const t = await target(a, exec)
      const d = await desk.draft(t.id)
      const platform = platformOf(a, d)
      if (a.op === 'attach') {
        need(a.file, 'NEED_FILE', '把做好的图发到当前对话，或告诉我它的本机路径。')
        const k0 = kindOf(d, platform)
        const role = a.role || (platform === 'wechat' ? 'cover' : k0.form === 'note' || platform === 'douyin' ? 'page' : 'cover')
        const slot = Number.isInteger(a.slots?.[0]) ? a.slots[0] : 0
        const data = await readLocal(a.file, fileOf)
        const item = await desk.addMedia(t.id, { role, platform, slot, data, source: '对话里做好的图' })
        return { ok: true, attached: true, draftId: t.id, platform, role, slot, mediaId: item.id,
          next: `第 ${slot + 1} 张已经放回这一篇。`, show: { kind: 'draft', id: t.id, part: 'pictures' } }
      }
      const k = kindOf(d, platform)
      const role = a.role || (platform === 'wechat' ? 'cover' : k.form === 'note' ? 'page' : 'cover')
      const v = d.versions[k.key]?.[d.current[k.key]]
      need(v, 'EMPTY', '这个版本还没有稿子，先写。')
      let slots = Array.isArray(a.slots) && a.slots.length ? a.slots : null
      if (!slots) {
        const count = role === 'page' ? await desk.picturesFor(t.id, platform) : role === 'inline' ? Math.min(4, Math.max(1, (v.body.markdown?.match(/^##\s/gm) || []).length || 2)) : 1
        const have = new Set((d.media || []).filter((m) => m.role === role && m.platform === platform).map((m) => m.slot))
        slots = Array.from({ length: count }, (_, i) => i).filter((i) => role === 'cover' || !have.has(i))
        if (!slots.length) return { ok: true, started: false, message: '这一组图已经齐了。要重做哪一张，说位置。', show: { kind: 'draft', id: t.id, part: 'pictures' } }
      }
      pictureGate(d, platform, role, slots)
      const r = await produce.make({ draftId: t.id, platform, role, slots, note: a.note || '', sourceSessionId: exec?.agent?.session?.id })
      return { ok: true, ...r, draftId: t.id, platform, role, slots, show: { kind: 'draft', id: t.id, part: 'pictures' } }
    }),

    make('desk_origin', [
      '这篇稿子的对标原作。read：读资料库里已有的正文、配文或逐字稿和完整链接。',
      'link：只登记用户提供的完整原帖链接。需要原视频或原图时，请用户把文件发到当前对话。',
      'attach：把用户提供的本机文件或已经剪好的成片登记进稿件。role=video 原片、role=audio 原声、role=film 成片。',
      '后台剪辑完成后在原对话挂回成片时，attach 必须带上这次制作的 draftId 和 platform。',
      'video：读取参考原片的逐字稿和镜头表。file 可导入用户给的参考视频；用户给的是自己录制的视频时，用 sourceRole=take 与 file 把它单独保存。',
      'audio：从已保存的参考原片或本人录制中提取音频。两者都有时，根据用户描述传 sourceRole；需要分离人声时用声音工作台的 voice_separate。',
      'images：用户已在当前对话发来图片附件时用，按发送顺序传附件 ID（PNG、JPEG、WebP）。有原素材时，新图默认作为新增素材，只有用户明说要换原素材才用 replace=true。',
      '同一段对话收到新链接时，在当前稿件更新出处，原素材继续由用户上传。',
      'use-background：用户试听并选择用原伴奏后，带 separationId 把当前原片的去人声轨写回复刻制作。不要使用原音频。',
      'material：用户发来**自己的**素材（自己的视频、自己的图），要复刻别人的视频但换成自己的内容时用。files 填对话附件的 id（sha256:…）按顺序，素材进这一篇的素材区，复刻方案再排镜头时优先用它们。别把用户自己的素材当原片（attach role=video 是原片，不是这里的素材）。',
      'refresh：小红书链接缺访问参数或打不开时，按同一个笔记 ID 换新链接（雷达里已有就不花钱；没有按标题搜一次）；用户贴了 App 的分享链接就放进 pasted。只认同一篇。',
    ].join(''), {
      op: { ...str('操作；省略＝read'), enum: ['read', 'link', 'attach', 'video', 'images', 'material', 'audio', 'use-background', 'refresh'] },
      draftId: str('稿子 ID；可省略'),
      platform: { ...str('稿件版本对应的平台'), enum: ['xiaohongshu', 'douyin', 'wechat'] },
      file: str('video / attach：用户给的文件的对话附件 ID（sha256:…）或本机路径'),
      role: { ...str('attach：挂成原片、原声还是成片'), enum: ['video', 'audio', 'film'] },
      name: str('attach：这个文件叫什么，写给人看的'),
      seconds: { ...str('attach：音频或视频的时长，秒'), type: 'number' },
      files: { type: 'array', items: { type: 'string' }, description: 'images / material：用户在对话里发的附件的 id（sha256:…）或本机路径，按上传顺序排列' },
      replace: { type: 'boolean', description: 'images：用户明说要换掉原图时才填 true；默认这些图只当素材' },
      separationId: str('use-background：试听过的去人声轨所在的分离任务 ID'),
      sourceRole: { ...str('video / audio / use-background：reference 参考原片、take 本人录制'), enum: ['reference', 'take'] },
      url: str('link：仅登记出处，保留完整原帖链接及参数'),
      pasted: str('refresh：用户贴的分享链接（整段原样）'),
    }, async (a, exec) => {
      const linkAction = a.op === 'link' || a.op === 'obtain'
      const t = await target(a, exec, { create: linkAction })
      const d = t.id ? await desk.draft(t.id) : null
      if (a.op && a.op !== 'read') {
        need(d && d.kind !== 'desk', 'NO_DRAFT', '素材可以留在当前对话。要登记到作品时，请先选定或创建对应项目。')
      }
      if (a.op === 'images') {
        const platform = platformOf(a, d)
        const original = d?.refs?.[platform]
        const savedIds = original?.attachmentIds
        if (a.replace !== true && original?.kind === 'images' && produce.originalEvidence
          && (!a.files?.length || (savedIds?.length === a.files.length && a.files.every((id, i) => id === savedIds[i])))) {
          return { ...await produce.originalEvidence(t.id, platform), draftId: t.id, platform }
        }
        if ((original?.video || original?.shots?.length) && a.replace !== true) {
          need(Array.isArray(a.files) && a.files.length, 'BAD_COUNT', '把图片发到当前对话，或告诉我本机路径。')
          const have = (d.media || []).filter((m) => m.role === 'asset' && m.platform === platform).length
          const saved = []
          const picked = await Promise.all(a.files.slice(0, 18).map((f) => fileOf(f)))
          for (const [i, file] of picked.entries()) {
            const item = await desk.addMedia(t.id, { role: 'asset', platform, slot: have + i, data: await readLocal(file.path, fileOf), source: '用户在对话里给的素材' })
            saved.push(item.id)
          }
          return { ok: true, kept: 'original', materials: saved.length, draftId: t.id, platform,
            next: `你新发的 ${saved.length} 张已存为这篇的素材。如需更换参考原图，请在对话里指出要用哪几张。`,
            show: { kind: 'draft', id: t.id, part: 'origin' } }
        }
        need(FORMS_OF[platform]?.includes('note'), 'BAD_PLATFORM', '请选择小红书或抖音的图文版本。')
        const picked = await Promise.all((a.files || []).slice(0, 18).map((file) => fileOf(file)))
        const result = await produce.importOriginalImages({ draftId: t.id, platform, files: picked.map((f) => f.path) })
        return { ...result, draftId: t.id, platform, show: { kind: 'draft', id: t.id, part: 'origin' } }
      }
      if (a.op === 'attach') {
        need(a.file, 'NEED_FILE', '把要挂进来的文件发到当前对话，或给出它的本机路径。')
        const platform = platformOf(a, d)
        const found = await fileOf(a.file)
        const result = await desk.attachReference(t.id, platform, {
          file: found.path, role: a.role === 'film' ? 'film' : a.role === 'audio' ? 'audio' : 'video', name: a.name || found.name, seconds: a.seconds,
          ...(exec?.filmDelivery && { delivery: exec.filmDelivery, signal: exec.signal }),
        })
        return { ...result, draftId: t.id, platform, show: { kind: 'draft', id: t.id, part: result.role === 'film' ? 'film' : 'origin' },
          next: result.role === 'film' ? '成片已保存，可以在成稿区预览。'
            : result.role === 'audio' ? '原声已保存，可用于这篇的制作。' : '原片已保存，可用于这篇的参考。' }
      }
      if (a.op === 'material') {
        // 用户自己的素材：视频，或者图片。先收进这一篇的素材区，复刻方案排镜头时优先用它们。
        const platform = platformOf(a, d)
        const refs = Array.isArray(a.files) && a.files.length ? a.files : a.file ? [a.file] : []
        need(refs.length, 'BAD_COUNT', '把素材发到当前对话，或给出它们的本机路径。')
        const saved = []
        for (const ref of refs.slice(0, 20)) {
          const found = await fileOf(ref)
          const out = await produce.takeMaterial({ draftId: t.id, platform, file: found.path, name: found.name, signal: exec?.signal })
          if (out?.media?.id) saved.push({ id: out.media.id, name: found.name })
        }
        return { ok: true, materials: saved, count: saved.length, draftId: t.id, platform,
          next: `这 ${saved.length} 个素材已存到这篇。逐镜方案要按它们排镜头时，重新出一次复刻方案（video_remake），素材会一起交过去。`,
          show: { kind: 'draft', id: t.id, part: 'assets' } }
      }
      if (a.op === 'audio' || a.op === 'use-background') {
        const platform = platformOf(a, d)
        const input = { draftId: t.id, platform, signal: exec?.signal, sourceRole: a.sourceRole }
        if (a.op === 'use-background') need(a.separationId, 'NEED_ID', '请选择并试听一条去人声轨，需要它的分离任务 ID。')
        const result = a.op === 'audio' ? await produce.referenceAudio(input) : await produce.useReferenceBackground({ ...input, id: a.separationId })
        return { ...result, draftId: t.id, platform, show: { kind: 'draft', id: t.id, part: a.op === 'audio' ? 'audio' : 'music' } }
      }
      if (linkAction) {
        const platform = platformOf(a, d)
        need(produce.registerOriginalLink, 'UNAVAILABLE', '当前工作台无法登记原帖链接。')
        const result = await produce.registerOriginalLink({ draftId: t.id, platform, url: a.url })
        return { ...result, draftId: t.id, platform, show: { kind: 'draft', id: t.id, part: 'origin' }, next: result.available
          ? '使用当前稿件已经上传的原素材。'
          : result.pending ? '原片已上传，等待本机分析。' : '请把原视频或原图发到当前对话。' }
      }
      if (a.op === 'video') {
        const platform = platformOf(a, d)
        need(FORMS_OF[platform]?.includes('video'), 'BAD_PLATFORM', '请指定原片对应的小红书或抖音视频版本。')
        const found = a.file ? await fileOf(a.file) : null
        if (a.sourceRole === 'take') {
          need(found, 'NEED_RECORDING', '把本人录制的视频发到当前对话，或给出它的本机路径。')
          const saved = await produce.saveRecording({ draftId: t.id, platform, file: found.path, signal: exec?.signal })
          return { ...saved, draftId: t.id, platform, show: { kind: 'draft', id: t.id, part: 'take' } }
        }
        need(produce.videoReference, 'UNAVAILABLE', '当前工作台无法分析本地原片。')
        const result = await produce.videoReference({ draftId: t.id, platform, file: found?.path, signal: exec?.signal })
        return { ...result, draftId: t.id, platform }
      }
      if (a.op !== 'refresh') {
        if (!produce.origin) return { available: false, reason: '读不到原作。' }
        const o = await produce.origin(t.id)
        if (!o.available) return { ...o, draftId: t.id }
        const text = String(o.text || '')
        return { ok: true, draftId: t.id, ...o, text: text.slice(0, 6000),
          note: o.form === 'video' && !(o.spoken && text.trim()) ? '资料库没有这条视频的旁白逐字稿。请先把原视频发到当前对话，再读本机转写。'
            : text ? (o.spoken ? '这是已存的逐字稿，可能有错字。' : '这是原作的正文或配文。') : '雷达里没有存下这条的正文。',
          ...(/xiaohongshu\.com/.test(o.url || '') && !/[?&]xsec_token=/.test(o.url) ? { link: '这条小红书链接缺访问参数，浏览器里打不开；用 op=refresh 换新链接。' } : {}),
          show: { kind: 'draft', id: t.id, part: 'origin' } }
      }
      const isXhs = url => Boolean(xhsNoteId(url) || isXhsShortLink(url))
      const currentLink = draftSourceLink(d, platformOf(a, d))
      const src = isXhs(currentLink) ? { url: currentLink, title: d.source?.sources?.find(x => x.url === currentLink)?.title || d.title }
        : (d.source?.sources || []).find((x) => isXhs(x.url)) || (d.sample && isXhs(d.sample.url) ? d.sample : null) || (isXhs(d.link) ? { url: d.link, title: d.title } : null)
      need(src, 'NO_XHS', '这篇没有小红书原帖链接。')
      const r = await produce.refreshLink({ id: t.id, url: src.url, title: src.title || d.title, ...(a.pasted ? { pasted: a.pasted } : {}) })
      if (!r.url) return { ok: false, draftId: t.id, reason: r.reason, next: '请用户在小红书 App 里分享这篇，把链接贴进来，再用 pasted 调一次。' }
      return { ok: true, draftId: t.id, url: r.url, cached: Boolean(r.cached), show: { kind: 'draft', id: t.id, part: 'origin' } }
    }),

    make('desk_export', [
      '成稿的收尾。用户指定篇名可直接传 title。package：导出抖音、小红书或公众号发布包（一个文件夹，图或成片没齐也能导，会说缺什么）。',
      `theme：换公众号排版（${Object.values(THEMES).map((x) => `${x.id}=${x.label}`).join('、')}），只换样式不动字。`,
      'wechat：存进公众号草稿箱。先用 ask_user_question 确认；用户同意后带 confirmed=true 再调；没有头图时先出头图。',
    ].join(''), {
      op: { ...str('操作', true), enum: ['package', 'theme', 'wechat'] },
      draftId: str('稿子 ID；可省略'),
      title: str('用户指定的稿子标题'),
      platform: { ...str('package：目标平台；公众号也可导出本地 HTML、Markdown 和图片。theme、wechat 是公众号的，可以不填'), enum: Object.keys(PLATFORMS) },
      theme: { ...str('theme：排版风格'), enum: Object.keys(THEMES) },
      confirmed: { type: 'boolean', description: 'wechat：用户已经同意存草稿' },
    }, async (a, exec) => {
      const t = await target(a, exec)
      const d = await desk.draft(t.id)
      if (a.op === 'theme') {
        const n = await desk.setTheme(t.id, a.theme)
        return { ok: true, draftId: t.id, theme: n.wechatTheme, label: THEMES[n.wechatTheme].label, show: { kind: 'draft', id: t.id, part: 'theme' } }
      }
      if (a.op === 'wechat') {
        need(d.versions.wechat?.length, 'EMPTY', '还没有公众号版本，先写。')
        need((d.media || []).some((m) => m.role === 'cover' && m.platform === 'wechat'), 'NO_COVER', '存草稿要有头图。先用 desk_pictures 出头图。')
        need(a.confirmed === true, 'CONFIRM_FIRST', '存公众号草稿前要先问用户。用户同意后带 confirmed=true 再调一次。')
        const r = await produce.wechat({ draftId: t.id, exec })
        return { ok: true, draftId: t.id, ...r, show: { kind: 'draft', id: t.id, part: 'draftbox' } }
      }
      const platform = platformOf(a, d)
      const r = await produce.export({ draftId: t.id, platform })
      return { ok: true, draftId: t.id, platform, directory: r.directory, files: r.files, missing: r.missing || [],
        note: r.missing?.length ? `这是草稿包，还缺：${r.missing.join('、')}。补齐后要重新导出。` : platform === 'wechat' ? '本地公众号包已导出，打开 article.html 预览或手动粘贴；尚未存入公众号草稿箱。' : '发布包齐了。不代发，请用户打开 App 照着发。',
        show: { kind: 'draft', id: t.id, part: 'export' } }
    }),
  ]
}

/** The short note every conversation gets, so requests reach these tools from anywhere. */
export const SKILL_ROUTING = [
  '## 自媒体内容（自媒体工作台）',
  '用户要做自媒体内容时，在当前对话里直接用这些工具：desk_draft（开稿、找稿、加平台版本、定稿、定张数）、desk_write（存文案）、desk_look（画风）、desk_pictures（出图）、desk_origin（登记出处、读已上传原素材、换链接）、desk_export（发布包、公众号）、desk_study（拆解、出选题卡）、desk_week（选题箱、排期、复盘）。',
  '原视频和原图可直接拖到 DSH 消息输入框，发送到当前对话。已绑定稿件时，可用 desk_origin(op="link") 记下完整出处。只使用用户提供的原视频和原图。',
  '待办、咨询和仅发送附件都先留在对话。用户明确要做一件新作品时开稿；已在项目里时默认续做，明确另开时再建独立项目。',
  '制作能力按用户描述调用。成果和确认都回到当前自媒体对话，成片、图文和旁白在成稿区预览。条件已齐时继续做，需要取舍时在当前对话调用 ask_user_question。',
  '先判断用户要做什么（找选题、写、加一个版本、改某处、出图、导出、复刻、口播、配旁白）。开始制作而形式不明确时，用 ask_user_question 问「这次想做图文、视频，还是长文？」。用户说了就直接继续；一次只问一件事。',
  '用到小功能时先读对应的技能。只向用户说操作和成果，用产品里的称呼，回复不要提工具名、技能名或内部参数。',
  '做参考图文或视频时，接着用户已经上传的原片或原图处理。完整链接给用户打开。在有待定的录制、参考或用音决策时问具体问题。',
].join('\n')
