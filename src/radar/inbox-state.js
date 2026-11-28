/**
 * 选题箱（并进爆款雷达）要的数据：选题来自工作台，研究、样本、对标来自雷达资料。
 * 形状见 island/src/types.ts 的 InboxState。只读，不发平台请求。
 */
import { stageTopics } from '../stage/desk-model.js'
import { boardOrder } from './board.js'

const pad = (n) => String(n).padStart(2, '0')
const day = (iso) => {
  const d = new Date(iso || '')
  return Number.isFinite(d.getTime()) ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : ''
}
const when = (iso) => {
  const d = new Date(iso || '')
  return Number.isFinite(d.getTime()) ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : ''
}
const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null)

/**
 * 贴进来的分享口令（「3.00 复制打开抖音，看看【xx的作品】……链接……口令码」）只留中间那句话。
 * 不是分享口令的原样返回。
 */
export function shareTitle(text) {
  const raw = String(text || '').trim()
  if (!/https?:\/\//.test(raw) && !/复制打开|复制这条/.test(raw)) return raw
  const t = raw
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^[\d.]+\s*/, '')
    .replace(/复制(打开|这条信息)[^，,]*[，,]\s*(看看)?/g, '')
    .replace(/【[^】]*】/g, '')
    .replace(/#\s*[^\s#]+/g, ' ')
    .replace(/[a-zA-Z0-9@:/.\s]{6,}$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return t || raw
}

/** 选题卡：去掉画布内部用的字段，分享口令只留那句话。 */
export function inboxTopics(overview) {
  return stageTopics(overview).map(({ _link, _index, ...topic }) => {
    const title = shareTitle(topic.title)
    return title === topic.title ? topic : { ...topic, title, note: topic.note || '贴进来的链接，点开能看原帖' }
  })
}

/**
 * @param overview  工作台的 overview（ideas、studies）
 * @param radar     DeskRadar（store）；没有就只给选题
 * @param studyId   要看哪个研究；省略＝最近动过的那个
 */
export async function inboxState({ overview, radar, studyId = '', configured = true } = {}) {
  const topics = inboxTopics(overview)
  const empty = { topics, studies: [], samples: [], accounts: [], keywords: [], collect: null, configured }
  if (!radar?.store) return empty
  let list = []
  try { list = await radar.store.studies() } catch { return empty }
  const studies = list.map((s) => ({
    id: s.id, title: s.title, used: s.used || 0, budget: s.budget || 0,
    samples: s.counts?.samples || 0, accounts: s.counts?.accounts || 0, platforms: s.platforms || [], updatedAt: s.updatedAt || '',
  }))
  const current = studies.find((s) => s.id === studyId) || studies[0]
  if (!current) return { ...empty, studies }
  let view
  try { view = await radar.store.studyView(current.id) } catch { return { ...empty, studies, studyId: current.id } }
  const rows = boardOrder(view.samples)
  const samples = rows.map((r, i) => ({
    id: r.evidenceId,
    rank: i + 1,
    title: String(r.title || ''),
    account: r.author?.name || '未知账号',
    followers: num(r.author?.followers),
    platform: r.platform,
    form: r.form || (r.platform === 'wechat' ? 'article' : ''),
    likes: num(r.metrics?.likes),
    collects: num(r.metrics?.collects),
    multiple: num(r.heat?.multiple),
    tags: Array.isArray(r.heat?.tags) ? r.heat.tags : [],
    day: day(r.publishedAt || r.sampledAt),
    url: r.url || '',
    broken: Boolean(r.deskBreakdown),
    keyword: r.keyword || '',
  }))
  // 搜过的关键词：新的在前，去重。
  const batches = [...(view.batches || [])].sort((a, b) => String(b.sampledAt || '').localeCompare(String(a.sampledAt || '')))
  const keywords = [...new Set(batches.map((b) => String(b.keyword || '').trim()).filter(Boolean))]
  const last = batches[0]
  const inLast = new Set(last?.keys || [])
  const lastTags = rows.filter((r) => inLast.has(`${r.platform}:${r.itemId}`)).map((r) => r.heat?.tags || [])
  const collect = last ? {
    at: when(last.sampledAt), platform: last.platform || '', keyword: last.keyword || '', count: last.count || 0,
    abnormal: lastTags.filter((t) => t.includes('超常')).length,
    small: lastTags.filter((t) => t.includes('小号爆款')).length,
    cached: Boolean(last.reused || last.cached),
  } : null
  // 对标：雷达存下的账号；没存过的话，从样本里数出常出爆款的作者。
  let accounts = (view.accounts || []).map((a) => ({
    id: a.id || a.authorId || a.name, name: a.name || a.title || '未知账号', platform: a.platform || '',
    followers: num(a.followers), samples: num(a.samples) || 0, hits: num(a.hits) || 0,
  }))
  if (!accounts.length) {
    const by = new Map()
    for (const s of samples) {
      const key = `${s.platform}:${s.account}`
      const a = by.get(key) || { id: key, name: s.account, platform: s.platform, followers: s.followers, samples: 0, hits: 0 }
      a.samples += 1
      if (s.tags.includes('超常')) a.hits += 1
      by.set(key, a)
    }
    accounts = [...by.values()].filter((a) => a.hits > 0 || a.samples > 1).sort((a, b) => b.hits - a.hits || b.samples - a.samples).slice(0, 12)
  }
  return { topics, studies, studyId: current.id, samples, accounts, keywords, collect, configured }
}
