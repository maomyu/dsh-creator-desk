import { FORMS, kindOf } from '../flow.js'
import { PLATFORMS as PLATFORM_LABEL } from '../platforms.js'

const stamp = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 当前在看的那一版：平台 + 版本条目，和一个稳定的 key（用来让页面在换版时重画） */
export function currentVersion(draft, platform) {
  const key = (platform && kindOf(draft, platform).key) || ''
  const list = (key && draft?.versions?.[key]) || []
  const index = key && Number.isInteger(draft?.current?.[key]) ? draft.current[key] : list.length - 1
  const entry = list[index] || list[list.length - 1] || null
  return { key, platform, list, index: entry ? list.indexOf(entry) : -1, entry, body: entry?.body || {} }
}

/** 选题：灵感、雷达卡、拆解，全落在同一张桌子上 */
export function stageTopics(overview) {
  const ideas = overview?.ideas || []
  const topics = ideas.map((idea, i) => {
    // 拆解派生出来的选题仍是 kind:'radar'，来源记在 studyId 上。
    const source = idea.studyId ? 'breakdown' : idea.kind === 'radar' ? 'radar' : 'idea'
    const tags = idea.topic?.sources?.flatMap((item) => item.tags || []) || []
    const samples = (idea.topic?.sources || []).slice(0, 2).map((sample, n) => ({
      rank: n + 1,
      title: sample.title || '样本',
      stat: sample.metrics?.likes != null ? `${sample.metrics.likes} 赞` : undefined,
    }))
    return {
      id: idea.id,
      title: idea.text || idea.topic?.title || '还没写题目',
      note: idea.topic?.hook || (idea.link ? '这一条是链接，点开能看原帖' : tags.slice(0, 3).join(' · ')),
      source,
      samples: samples.length ? samples : undefined,
      at: idea.createdAt ? stamp(idea.createdAt).slice(0, 5) : '',
      written: idea.status === 'writing',
      broken: Boolean(idea.studyId) || source === 'breakdown',
      _link: idea.link || '',
      _index: i,
    }
  })
  // 拆解本身也摆在「拆解」里：还没派生成选题的那条也看得见，不然这一页会空着。
  for (const study of overview?.studies || []) {
    if (!study?.id) continue
    topics.push({
      id: study.id,
      title: study.title || '拆解',
      note: study.breakdown?.hook || '这条拆过了，还没落成选题',
      source: 'breakdown',
      study: true,
      at: study.createdAt ? stamp(study.createdAt).slice(0, 5) : '',
      broken: true,
      _link: study.sample?.url || '',
      _index: topics.length,
    })
  }
  return topics
}

const DAY_MS = 86400000
const pad2 = (n) => String(n).padStart(2, '0')
export const isoDay = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
/** 这一周的周一，ISO */
export function weekStartOf(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return isoDay(d)
}
export const dayIndexOf = (date) => (new Date(date).getDay() + 6) % 7

/** 从某一周的周一挪几周，ISO */
const weekAt = (start, offset) => {
  if (!offset) return start
  const d = new Date(`${start}T00:00:00`)
  d.setDate(d.getDate() + Number(offset) * 7)
  return isoDay(d)
}

/**
 * 排期：一周七列 + 待排区。
 * 传了 weekOffset 就按目标周分桶：别的周的排期不进这一周，也不塞进待排，
 * 免得同一张卡在每一周都冒出来。没传就还是看本周。
 */
export function stageSchedule(overview, now = new Date(), { weekOffset = null } = {}) {
  const start = weekAt(weekStartOf(now), weekOffset)
  const startTime = new Date(`${start}T00:00:00`).getTime()
  const endTime = startTime + 7 * DAY_MS
  const slots = []
  const backlog = []
  const drafts = overview?.drafts || []
  // 每一张排期卡先按自己的日期算一遍：目标周里的进周历，别周的留着不进待排。
  const rows = []
  for (const slot of overview?.schedule || []) {
    const at = new Date(slot.at)
    if (!Number.isFinite(at.getTime())) continue
    const draft = drafts.find((item) => item.id === slot.draftId)
    const key = draft ? kindOf(draft, slot.platform).key : ''
    const form = slot.form || draft?.kinds?.[slot.platform]?.form || (draft?.platform === slot.platform && draft.form)
    // 发过的是 published；当前这一版定过稿的算「已定稿」，动过笔的待检查，其余还没定稿。
    const published = slot.status === 'published'
    // finalKeys 由总览按当前版本算好；老数据只有 finals 的布尔值时照旧认。
    const final = Boolean(key && (Array.isArray(draft?.finalKeys)
      ? draft.finalKeys.includes(key)
      : draft?.finals?.[key] === true))
    // 到点了还没标成发布：排期页给这张卡一个「已发了」的按钮。
    const due = !published && at.getTime() <= now.getTime()
    rows.push({
      at,
      row: {
        id: slot.id,
        title: slot.title || '还没命名',
        time: `${pad2(at.getHours())}:${pad2(at.getMinutes())}`,
        platform: PLATFORM_LABEL[slot.platform] || '',
        ...(FORMS[form] && { formLabel: FORMS[form] }),
        status: published ? 'published' : final ? 'ready' : draft?.hasVersion ? 'check' : 'draft',
        ...(due ? { due: true } : {}),
      },
    })
  }
  for (const { at, row } of rows) {
    if (at.getTime() >= startTime && at.getTime() < endTime) slots.push({ ...row, day: dayIndexOf(at) })
    else if (weekOffset == null) backlog.push(row)
  }
  for (const draft of drafts) {
    for (const ready of draft.ready || []) {
      // 排在哪一周都算排过了：不然同一张卡会在每一周的待排里都出现一次。
      // 先认稿子 + 平台，再退回按标题认（老排期没有平台键时）。
      const placed = (overview?.schedule || []).some((slot) => slot.draftId === draft.id && slot.platform === ready.platform)
        || rows.some(({ row }) => row.title === ready.title)
      if (placed) continue
      const form = ready.form || draft.kinds?.[ready.platform]?.form || (draft.platform === ready.platform && draft.form)
      backlog.push({ id: `${draft.id}:${ready.platform}`, title: ready.title || draft.title, time: '20:00', platform: PLATFORM_LABEL[ready.platform] || '', ...(FORMS[form] && { formLabel: FORMS[form] }), status: draft.hasVersion ? 'check' : 'draft' })
    }
  }
  return { weekStart: start, today: isoDay(now), slots, backlog }
}

export const SAY = {
  placed: (day, time) => `排进去了：${day} ${time}。到那天「本周」会把它列出来——只提醒，不代发。`,
  rescheduled: (day, time) => `改好了：这一篇挪到${day} ${time}。到那天「本周」会把它列出来——只提醒，不代发。`,
}
