/**
 * 声音画布的数据模型：把配音工程、音色库、分离记录和挂着的原帖，
 * 翻成旁白、音色库、分离、原帖四块画布要的形状。
 * 只有纯函数，不碰 DOM、不发请求；界面只说日常的话。
 */

export const PLATFORM_LABEL = { douyin: '抖音', xiaohongshu: '小红书', wechat: '公众号' }
export const SOURCE_KIND = { douyin: '抖音视频', xiaohongshu: '小红书视频', wechat: '公众号音频' }

/** 分:秒，负数和不合法值都算 0 */
export const clock = (sec) => {
  const s = Math.max(0, Math.round(Number(sec) || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * 本机文件 → 能放的地址。只认绝对路径；地址栏在 document 里，所以调用时才取。
 * 没有地址就不放，界面自己退回「只走进度」。
 */
export const mediaUrl = (path) => {
  const p = String(path || '')
  if (!p.startsWith('/') || p.startsWith('//')) return ''
  if (typeof document === 'undefined' || !document?.baseURI) return ''
  try { return new URL('api/file?path=' + encodeURIComponent(p), document.baseURI).href } catch { return '' }
}

const pad2 = (n) => String(n).padStart(2, '0')

/** 11-18 21:04 */
export const stamp = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export const charsOf = (text) => [...String(text || '').replace(/\s/gu, '')].length

/** 还没配过的句子按字数估时长：中文一秒大约四个字 */
export const estimateSeconds = (text) => Math.max(1, Math.round((charsOf(text) / 4) * 10) / 10)

/** 每一段现在到哪一步，画在台词行尾 */
export const LINE_TAG = {
  running: '在配',
  changed: '改过 · 待重读',
  failed: '没配成',
  uncertain: '待核对',
  pending: '待配',
}

const baseName = (path) => String(path || '').split('/').pop() || ''

const segmentLines = (data) => {
  const segments = Array.isArray(data?.segments) ? data.segments : []
  return segments.map((seg, i) => ({
    id: seg.id || `s${i + 1}`,
    revision: seg.revision,
    text: String(seg.text || ''),
    n: Number(seg.index) || i + 1,
    seconds: Number(seg.seconds) > 0 ? Number(seg.seconds) : estimateSeconds(seg.text),
    status: seg.status || 'pending',
    audio: seg.audio || '',
  }))
}

/** 旁白：整条摊开，一句一行；版本栏就是这一条配过的每一版 */
export function stageNarration(data) {
  const project = data?.project || {}
  const rows = segmentLines(data)
  const versions = Array.isArray(data?.versions) ? data.versions : []
  const draft = data?.draft || null
  const voiceName = data?.voice?.label || '还没选音色'
  const speed = Number(project.speed) || 1

  const lines = rows.map((row) => ({
    id: row.id,
    dur: row.seconds,
    text: row.text,
    shot: row.n,
    edited: row.status === 'changed',
    status: row.status,
    audio: row.audio,
    revision: row.revision,
  }))

  const takes = versions.map((v) => ({
    id: `v${v.n}`,
    label: `旁白 v${v.n}`,
    voice: voiceName,
    speed,
    dur: Number(v.seconds) || 0,
    // 采用中的那版画布上已有「采用中」角标，小注不再重复一遍
    note: [v.adopted ? '' : v.exists ? '旧版，留着可切回' : '文件已移走'].filter(Boolean).join(' · '),
    adopted: Boolean(v.adopted),
    exists: Boolean(v.exists),
    file: v.file || '',
  }))

  const adopted = versions.find((v) => v.adopted) || versions[versions.length - 1] || null
  const total = Number(adopted?.seconds) > 0 ? Number(adopted.seconds) : rows.reduce((sum, row) => sum + row.seconds, 0)
  const running = rows.filter((row) => row.status === 'running').length
  const changed = rows.filter((row) => row.status === 'changed').length

  return {
    projectTitle: project.title || draft?.title || '还没命名',
    sourceDesk: draft ? '自媒体工作台' : null,
    sourceKind: draft ? SOURCE_KIND[draft.platform] || '视频' : '',
    voiceName,
    speed,
    lines,
    takes,
    takeId: adopted ? `v${adopted.n}` : takes.length ? takes[takes.length - 1].id : undefined,
    job: running
      ? {
          label: `正在配 ${running} 段`,
          progress: rows.length ? Math.round(((rows.length - running) / rows.length) * 100) : 0,
          left: '配好了放回这里',
        }
      : null,
    receipt:
      adopted && !running
        ? {
            title: `旁白 ${clock(total)}`,
            meta: `${rows.length} 段 · ${draft ? '已放回稿子' : '独立音频'}`,
            note: [stamp(adopted.at), `第 ${adopted.n} 版`, voiceName].filter(Boolean).join(' · '),
          }
        : null,
    // 价目由对话里的报价确认，画布不替它编一个数
    price: null,
    startAt: 0,
    autoplay: false,
    hasDraft: Boolean(draft),
    changedCount: changed,
    segmentCount: rows.length,
  }
}

/** 台词：编号、这一句、多长、再配到第几段，给右侧的提词卡 */
export function stageTranscript(data) {
  return segmentLines(data).map((row) => ({
    id: row.id,
    text: row.text,
    seconds: row.seconds,
    cite: [`第 ${row.n} 段`, LINE_TAG[row.status]].filter(Boolean).join(' · '),
    status: row.status,
    audio: row.audio,
    revision: row.revision,
  }))
}

const voiceStatus = (state) => (state === 'trained' ? 'ready' : state === 'training' ? 'training' : 'empty')

/** 音色库：我的声音在前，公共的在后；正在用的那一条标出来 */
export function stageVoices(voices, currentVoiceId = '') {
  const rows = Array.isArray(voices) ? voices : []
  const toItem = (row) => ({
    id: row.voiceId,
    name: row.label || row.voiceId,
    note: row.state === 'failed' ? '上次没练成，可以重来' : row.description || '',
    status: row.mine ? voiceStatus(row.state) : 'ready',
    inUse: Boolean(currentVoiceId) && row.voiceId === currentVoiceId,
    preview: row.preview || '',
    previewing: Boolean(row.previewing),
  })
  return {
    mine: rows.filter((row) => row.mine).map(toItem),
    shared: rows.filter((row) => !row.mine).map(toItem),
    authorization: '我的声音只来自你自己录的样本，授权只对这一个声音有效，随时可以收回。',
  }
}

const STAGE_AT = { extracting: 0.15, separating: 0.55 }

/** 分离：最近那一次，两条轨各自能听 */
export function stageSeparate(separations, data) {
  const list = Array.isArray(separations) ? separations : []
  const latest = list[0] || null
  const project = data?.project || {}
  const draft = data?.draft || null
  const fallbackSource = {
    title: project.title || '还没有原片',
    fileName: '',
    platform: PLATFORM_LABEL[draft?.platform] || '',
    durationSec: 0,
  }
  if (!latest) return { status: 'idle', progress: 0, source: fallbackSource, tracks: [], separatedAt: '' }

  const running = latest.status === 'running' || latest.status === 'cancelling'
  const failed = latest.status === 'failed' || latest.status === 'cancelled' || latest.status === 'interrupted'
  const status = running ? 'running' : latest.status === 'done' ? 'ready' : 'idle'
  const tracks = []
  if (status === 'ready') {
    if (latest.vocals) {
      tracks.push({
        id: 'vocal',
        label: '人声',
        note: latest.imported ? '导入的人声' : '从原片里分出来的',
        durationSec: Number(latest.seconds) || 0,
        inMix: true,
        seed: `vocal-${latest.id}`,
        file: latest.vocals,
        format: 'wav',
      })
    }
    if (latest.background) {
      tracks.push({
        id: 'bgm',
        label: '伴奏',
        note: '去掉了人声，可以直接当伴奏用',
        durationSec: Number(latest.seconds) || 0,
        inMix: true,
        seed: `bgm-${latest.id}`,
        file: latest.background,
        format: 'wav',
      })
    }
  }
  return {
    status,
    stageLabel: latest.status === 'cancelling' ? '正在停止' : ({
      extracting: '正在提取音频', separating: '正在分离人声和伴奏', normalizing: '正在处理音量',
    })[latest.stage],
    progress: running ? STAGE_AT[latest.stage] || 0.3 : status === 'ready' ? 1 : 0,
    eta: running ? '本机在分，一般一两分钟' : '',
    source: {
      title: project.title || baseName(latest.source) || '这一段',
      fileName: baseName(latest.source),
      platform: PLATFORM_LABEL[draft?.platform] || (latest.imported ? '导入' : '本机'),
      durationSec: Number(latest.seconds) || 0,
    },
    tracks,
    separatedAt: stamp(latest.at),
    note: failed ? latest.error || '上一次没分成，原片还在。' : '',
    id: latest.id,
  }
}

/** 原帖：链接只登记出处，原片得人自己放进来 */
export function stageSource(data, separations) {
  const draft = data?.draft || null
  const origin = draft?.source || null
  const url = origin?.url || ''
  const list = Array.isArray(separations) ? separations : []
  const done = list.find((row) => row.status === 'done' && row.vocals)
  const original = done
    ? {
        fileName: baseName(done.source) || '原片',
        durationSec: Number(done.seconds) || undefined,
        addedAt: stamp(done.at),
        kind: 'video',
      }
    : null
  return {
    post: url
      ? {
          platform: PLATFORM_LABEL[draft?.platform] || '',
          url,
          title: draft?.title || origin?.title || '',
        }
      : null,
    original,
    draftTitle: draft?.title || '',
    hasDraft: Boolean(draft),
  }
}

/** 画布自己说的话，统一放这儿改措辞 */
export const SAY = {
  adopted: (label) => `${label}已经换上了，放回稿子的也是这一版。`,
  edited: '这一句改好了，说「重读第几句」我就只重读改过的。',
  previewing: '试听在左边放，听着不对你说一声。',
  previewMissing: '这个音色还没有试听，在对话里说一句就做一个。',
  separationStarted: '分离在本机跑，分好了人声和伴奏会各出一轨。',
  separationCancel: '好，这次分离停下来，原片没动。',
  separationSaved: (label, path) => `${label}就在这儿：${path}`,
  attached: (name) => `要用这段原片：${name}。把文件拖进左边对话，我就能从里面分出人声。`,
  attachedDone: '文件已经在该在的地方，我去分人声和伴奏。',
  removed: '原片这一项拿掉了，想换再放一条进来。',
  copied: '链接复制好了',
  noDraft: '这一段是独立音频，没挂在稿子上，所以没有原帖。',
  noProject: '还没有打开的声音。左边说一句「给《…》配旁白」，或者打开一段以前的声音。',
}
