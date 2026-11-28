import { createHash } from 'node:crypto'
import { need, text, RadarError } from './errors.js'
export const PLATFORMS = ['douyin', 'xiaohongshu', 'wechat']
export const DOCS = {
  douyinSearch: 'https://docs.tikhub.io/370212780e0',
  douyinDetail: 'https://docs.tikhub.io/232379587e0',
  xhsSearch: 'https://docs.tikhub.io/420136398e0',
  xhsDetail: 'https://docs.tikhub.io/420136391e0',
  wechatDetail: 'https://docs.tikhub.io/511928397e0',
}
const scalar = (x, max = 1000) =>
  typeof x === 'string'
    ? x.slice(0, max)
    : typeof x === 'number' && Number.isSafeInteger(x)
      ? String(x)
      : ''
export function metric(x) {
  if (typeof x === 'string' && /^\d+$/.test(x)) x = Number(x)
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null
}
function date(x) {
  if (!x) return null
  const n = typeof x === 'number' && x < 1e12 ? x * 1000 : x
  const d = new Date(n)
  return Number.isFinite(d.getTime()) ? d.toISOString() : null
}
export function safeURL(value, platform) {
  try {
    const u = new URL(value),
      hosts = {
        douyin: ['www.douyin.com', 'www.iesdouyin.com', 'v.douyin.com'],
        xiaohongshu: ['www.xiaohongshu.com', 'xiaohongshu.com', 'xhslink.com', 'xhslink.cn'],
        wechat: ['mp.weixin.qq.com'],
      }
    need(
      u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        (!u.port || u.port === '443') &&
        hosts[platform]?.includes(u.hostname),
      'INVALID_URL',
      '请提供对应平台的 https 原文链接。',
    )
    u.hash = ''
    return u.href
  } catch {
    need(false, 'INVALID_URL', '请提供对应平台的 https 原文链接。')
  }
}
export function wechatURL(value) {
  const u = new URL(safeURL(value, 'wechat'))
  if (/^\/s\/[A-Za-z0-9_-]+$/.test(u.pathname)) {
    u.search = ''
  } else {
    need(u.pathname === '/s', 'INVALID_URL', '请提供公众号文章链接，路径应为 /s/文章标识 或包含文章标识参数的 /s。')
    const canonical = new URLSearchParams()
    for (const key of ['__biz', 'mid', 'idx', 'sn']) {
      need(u.searchParams.getAll(key).length === 1 && u.searchParams.get(key), 'INVALID_URL', '公众号长链接需要完整且唯一的 __biz、mid、idx、sn 文章标识。')
      canonical.set(key, u.searchParams.get(key))
    }
    u.search = canonical.toString()
  }
  return u.href
}
export function buildRequest(input) {
  need(
    PLATFORMS.includes(input.platform),
    'INVALID_PLATFORM',
    '请选择抖音、小红书或公众号。',
  )
  const platform = input.platform,
    kind = input.kind || 'search'
  need(
    ['search', 'detail'].includes(kind),
    'INVALID_KIND',
    '只支持搜索或单条详情。',
  )
  if (kind === 'search') {
    need(
      platform !== 'wechat',
      'UNSUPPORTED_SEARCH',
      '公众号关键词检索尚未接入已验证的接口。请提供文章链接读取详情，再保存调研与选题。',
    )
    const keyword = text(input.keyword, 80, '关键词'),
      sort = input.sort || 'popular',
      period = input.period || 'all'
    need(
      ['popular', 'latest', 'general'].includes(sort) &&
        ['all', 'day', 'week', 'halfyear'].includes(period),
      'INVALID_FILTER',
      '排序或时间范围无法识别。',
    )
    if (platform === 'douyin')
      return {
        service: 'tikhub',
        method: 'POST',
        path: '/api/v1/douyin/search/fetch_video_search_v2',
        body: {
          keyword,
          cursor: 0,
          sort_type: { popular: '1', latest: '2', general: '0' }[sort],
          publish_time: { all: '0', day: '1', week: '7', halfyear: '180' }[
            period
          ],
          filter_duration: '0',
          content_type: '1',
          search_id: '',
          backtrace: '',
        },
        docs: DOCS.douyinSearch,
      }
    return {
      service: 'tikhub',
      method: 'GET',
      path: '/api/v1/xiaohongshu/app_v2/search_notes',
      query: {
        keyword,
        page: 1,
        sort_type: {
          popular: 'popularity_descending',
          latest: 'time_descending',
          general: 'general',
        }[sort],
        note_type: '不限',
        time_filter: {
          all: '不限',
          day: '一天内',
          week: '一周内',
          halfyear: '半年内',
        }[period],
        search_id: '',
        search_session_id: '',
        source: 'explore_feed',
        ai_mode: 0,
      },
      docs: DOCS.xhsSearch,
    }
  }
  if (platform === 'wechat') {
    const url = wechatURL(text(input.url, 3000, '文章链接'))
    return {
      service: 'tikhub',
      method: 'POST',
      path: '/api/v1/wechat_mp/v2/fetch_article_detail_h5',
      body: { url, raw: false },
      docs: DOCS.wechatDetail,
    }
  }
  const id = text(input.itemId, 64, '作品 ID')
  need(
    platform === 'douyin' ? /^\d{10,30}$/.test(id) : /^[a-f\d]{24}$/i.test(id),
    'INVALID_ID',
    '作品 ID 格式不正确，请使用搜索结果中的 ID。',
  )
  return platform === 'douyin'
    ? {
        service: 'tikhub',
        method: 'GET',
        path: '/api/v1/douyin/app/v3/fetch_one_video_v2',
        query: { aweme_id: id },
        docs: DOCS.douyinDetail,
      }
    : {
        service: 'tikhub',
        method: 'GET',
        path: input.noteType === 'video' ? '/api/v1/xiaohongshu/app_v2/get_video_note_detail' : '/api/v1/xiaohongshu/app_v2/get_image_note_detail',
        query: { note_id: id },
        docs: DOCS.xhsDetail,
      }
}
/**
 * Picture hosts of the two platforms. Cover and note-picture addresses are only
 * ever kept, handed out or fetched when they are https on one of these.
 */
export const IMAGE_HOSTS = {
  xiaohongshu: ['rednotecdn.com', 'xhscdn.com', 'xiaohongshu.com'],
  douyin: ['douyinpic.com', 'byteimg.com', 'douyincdn.com', 'pstatp.com', 'zjcdn.com'],
}
/** `value` as an https address on a platform picture host, or ''. Without `platform`, either platform's hosts. */
export function imageURL(value, platform) {
  if (typeof value !== 'string' || !value || value.length > 2000) return ''
  try {
    const u = new URL(value)
    const hosts = platform ? IMAGE_HOSTS[platform] || [] : Object.values(IMAGE_HOSTS).flat()
    const host = u.hostname.toLowerCase()
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') &&
      hosts.some((d) => host === d || host.endsWith('.' + d))
      ? u.href
      : ''
  } catch {
    return ''
  }
}
// The API sometimes gives these CDNs' addresses as http; they answer on https for the same
// path, so such an address is kept as https (as xhsMediaFrom does) and never requested as http.
const picture = (value, platform) => imageURL(typeof value === 'string' ? value.replace(/^http:\/\//i, 'https://') : '', platform)
function dy(a) {
  if (!a || !/^\d{10,30}$/.test(scalar(a.aweme_id))) return null
  const id = scalar(a.aweme_id),
    s = a.statistics || {},
    author = a.author || {},
    cover = picture(a.video?.origin_cover?.url_list?.[0] || a.video?.cover?.url_list?.[0], 'douyin')
  return {
    platform: 'douyin',
    itemId: id,
    url: `https://www.douyin.com/video/${id}`,
    title: scalar(a.desc, 3000),
    body: '',
    publishedAt: date(a.create_time),
    durationMs: metric(a.video?.duration),
    author: {
      id: scalar(author.sec_uid || author.uid, 200),
      name: scalar(author.nickname, 200),
      followers: metric(author.follower_count),
    },
    metrics: {
      likes: metric(s.digg_count),
      comments: metric(s.comment_count),
      shares: metric(s.share_count),
      collects: metric(s.collect_count),
      views: metric(s.play_count),
    },
    availableContent: 'caption-only',
    // 封面地址（只存地址，不下载）。地址有时效，过期后要重新采集这条作品才有新的。老数据没有这个字段。
    ...(cover ? { cover } : {}),
  }
}
function xhs(value) {
  const a = value?.note || value?.note_card || value
  const id = scalar(a?.id || a?.note_id)
  if (!/^[a-f\d]{24}$/i.test(id)) return null
  const s = a.interact_info || a,
    u = a.user || a.author || {},
    images = (Array.isArray(a.images_list) ? a.images_list : [])
      .map((x) => picture(x?.url_size_large || x?.url || x?.original, 'xiaohongshu'))
      .filter(Boolean)
      .slice(0, 9)
  // Xiaohongshu shows a note to a browser only with the xsec_token its search handed out
  // (without it: 「当前内容无法展示」 or a login wall). Keep it in the link.
  const token = scalar(a?.xsec_token || value?.xsec_token, 300)
  const xsec = /^[A-Za-z0-9_\-=+/]{8,300}$/.test(token) ? `?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_search` : ''
  return {
    platform: 'xiaohongshu',
    itemId: id,
    url: `https://www.xiaohongshu.com/explore/${id}${xsec}`,
    title: scalar(a.title || a.display_title, 3000),
    body: scalar(a.desc, 12000),
    publishedAt: date(a.time ?? a.create_time ?? a.timestamp),
    durationMs: null,
    author: {
      id: scalar(u.user_id || u.userid || u.id, 200),
      name: scalar(u.nickname || u.nick_name, 200),
      followers: null,
    },
    metrics: {
      likes: metric(s.liked_count ?? s.likes),
      comments: metric(s.comment_count ?? s.comments_count),
      shares: metric(s.share_count ?? s.shared_count),
      collects: metric(s.collected_count),
      views: null,
    },
    availableContent: typeof a.desc === 'string' ? 'text-only' : 'title-only',
    ...(typeof a.type === 'string' ? { form: a.type === 'video' ? 'video' : 'image' } : {}),
    // 配图地址（只存地址，不下载，最多 9 张）。地址有时效，过期后要重新采集这条笔记才有新的。老数据没有这个字段。
    ...(images.length ? { images } : {}),
  }
}
function wx(data, url) {
  const a = data?.content
  if (!a || typeof a.title !== 'string') return null
  const canonical = wechatURL(url)
  return {
    platform: 'wechat',
    itemId: createHash('sha256').update(canonical).digest('hex').slice(0, 24),
    url: canonical,
    title: scalar(a.title, 3000),
    body: scalar(a.content_text || a.desc, 20000),
    publishedAt: date(a.create_timestamp || a.ori_create_time),
    durationMs: null,
    author: {
      id: scalar(a.user_name, 200),
      name: scalar(a.nick_name || a.author, 200),
      followers: null,
    },
    metrics: {
      likes: null,
      comments: null,
      shares: null,
      collects: null,
      views: null,
    },
    availableContent: a.content_text ? 'text-only' : 'summary-only',
  }
}
const XHS_MEDIA = /(^|\.)(rednotecdn\.com|xhscdn\.com|xiaohongshu\.com)$/i
/** The playable address of a 小红书 video note, from a detail payload. Kept in memory only. */
export function xhsMediaFrom(payload, id) {
  const raw = payload?.data?.data
  const notes = (Array.isArray(raw) ? raw : [raw]).flatMap((e) => e?.note_list || (e ? [e] : []))
  const note = notes.find((n) => n?.id === id) || {}
  const ok = (v) => { try { const u = new URL(String(v)); return /^https?:$/.test(u.protocol) && XHS_MEDIA.test(u.hostname) ? u.href.replace(/^http:/, 'https:') : '' } catch { return '' } }
  let video = ''
  for (const s of note.video_info_v2?.media?.stream?.h264 || []) for (const c of [s?.master_url, ...(s?.backup_urls || [])]) if (!video) video = ok(c)
  return { video, form: note.type === 'video' ? 'video' : note.type ? 'image' : '' }
}
export function normalize(payload, input) {
  need(
    payload && typeof payload === 'object' && !Array.isArray(payload),
    'UPSTREAM_SHAPE',
    '接口未返回可识别的数据。不会自动再次计费请求。',
  )
  if (payload.code !== undefined && ![0, 200].includes(payload.code)) {
    throw Object.assign(new RadarError('UPSTREAM_REJECTED', '数据服务未完成这次请求。请检查接口与密钥中的状态；本次不会自动重试。'), {
      requestState: [400, 401, 402, 403, 404, 413, 422, 429].includes(payload.code) ? 'rejected' : 'uncertain',
    })
  }
  const d = payload.data
  need(
    d && typeof d === 'object',
    'UPSTREAM_EMPTY',
    '接口没有返回内容；可能仍已计费，不会自动重试。',
  )
  let rows,
    recognized = false,
    hasMore = false
  if (input.platform === 'douyin') {
    if ((input.kind || 'search') === 'search') {
      const page = d.business_data ? d : d.data
      recognized = Array.isArray(page?.business_data)
      rows = page?.business_data?.map((x) => dy(x?.data?.aweme_info))
      hasMore =
        page?.business_config?.has_more === 1 ||
        page?.has_more === 1 ||
        page?.has_more === true
    } else {
      const list = d.aweme_details || d.data?.aweme_details
      const one = d.aweme_detail || d.data?.aweme_detail
      recognized = Array.isArray(list) || Boolean(one)
      rows = (list || (one ? [one] : [])).map(dy)
      if (!recognized && Array.isArray(d.filter_list))
        need(
          false,
          'CONTENT_UNAVAILABLE',
          '这条作品不可读取（可能删除、私密或受限）；不会自动请求备用接口。',
        )
    }
  } else if (input.platform === 'xiaohongshu') {
    const page = d.data && typeof d.data === 'object' ? d.data : d
    // Detail endpoints answer { data: [{ note_list: [note] }] }; search answers { data: { items } }.
    const nested = Array.isArray(page) ? page.flatMap((e) => (Array.isArray(e?.note_list) ? e.note_list : e && typeof e === 'object' ? [e] : [])) : null
    const list = nested || page.items || page.notes
    const one = nested ? null : page.note || page.note_card
    recognized = Array.isArray(list) || Boolean(one)
    rows = (list || (one ? [one] : [])).map(xhs)
    if (input.kind === 'detail' && nested) {
      rows = rows.filter((r) => r?.itemId === input.itemId)
      if (!rows.length) throw Object.assign(new RadarError('CONTENT_UNAVAILABLE', '小红书没有返回这条笔记，可能已删除、设为私密或暂时不可见。'), { requestState: 'received' })
    }
    const nextPage = metric(d.next_page ?? page.next_page)
    const currentPage = metric(d.page ?? page.page)
    hasMore = page.has_more === true || page.has_more === 1 ||
      (nextPage !== null && currentPage !== null && nextPage > currentPage)
  } else {
    const one = wx(d, input.url)
    recognized = Boolean(one)
    rows = one ? [one] : []
  }
  need(
    recognized,
    'UNRECOGNIZED_SCHEMA',
    '接口的数据结构与当前适配不一致；没有生成空报告，也不会自动重试。请更新插件后再试。',
  )
  const items = [
    ...new Map((rows || []).filter(Boolean).map((x) => [x.itemId, x])).values(),
  ].slice(0, 50)
  need(
    !(rows?.length && !items.length),
    'UNRECOGNIZED_SCHEMA',
    '接口返回了内容，但作品字段无法识别。请更新适配后重试。',
  )
  return {
    items,
    hasMore,
    truncated: (rows?.length || 0) > 50,
    unrecognizedRows: (rows?.length || 0) - (rows || []).filter(Boolean).length,
  }
}

const isDouyin = (u) => /(^|\.)(douyin|iesdouyin)\.com$/.test(u.hostname)
const isXhs = (u) => /(^|\.)xiaohongshu\.com$/.test(u.hostname)
const douyinId = (u) => u.pathname.match(/\/(?:video|note|share\/video)\/(\d{10,30})/)?.[1] || u.searchParams.get('modal_id') || u.searchParams.get('aweme_id')
const xhsId = (u) => u.pathname.match(/\/(?:explore|discovery\/item|item)\/([a-f\d]{24})/i)?.[1] || u.searchParams.get('noteId')

/**
 * A pasted Douyin / Xiaohongshu link → { platform, itemId }. Short links
 * (v.douyin.com, xhslink.com) are followed once to their canonical page; only
 * the two platforms' own hosts are ever requested. No paid API is used here.
 */
export async function itemFromLink(raw, { fetcher = fetch, signal } = {}) {
  const found = String(raw ?? '').match(/https?:\/\/[^\s，。]+/)
  need(found, 'INVALID_URL', '没认出链接。请贴抖音或小红书作品的完整链接。')
  let u
  try { u = new URL(found[0]) } catch { need(false, 'INVALID_URL', '链接格式不对。') }
  const short = { 'v.douyin.com': 'douyin', 'xhslink.com': 'xiaohongshu', 'www.xhslink.com': 'xiaohongshu', 'xhslink.cn': 'xiaohongshu', 'www.xhslink.cn': 'xiaohongshu' }
  if (short[u.hostname]) {
    const r = await fetcher(u.href, { redirect: 'manual', signal, headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' } })
    const to = r.headers.get('location')
    need(to, 'INVALID_URL', '短链接没有跳转到作品页，请在 App 里复制完整链接。')
    u = new URL(to, u.href)
  }
  const dy = isDouyin(u)
  const xhs = isXhs(u)
  need(dy || xhs, 'INVALID_URL', '目前只认抖音、小红书的作品链接；公众号文章请直接贴 mp.weixin.qq.com 链接。')
  if (dy) {
    const id = douyinId(u)
    need(id && /^\d{10,30}$/.test(id), 'INVALID_URL', '这个抖音链接里没有作品 ID。')
    return { platform: 'douyin', itemId: id, url: `https://www.douyin.com/video/${id}` }
  }
  const id = xhsId(u)
  need(id && /^[a-f\d]{24}$/i.test(id), 'INVALID_URL', '这个小红书链接里没有笔记 ID。')
  const token = u.searchParams.get('xsec_token') || ''
  const xsec = /^[A-Za-z0-9_\-=+/]{8,300}$/.test(token) ? `?xsec_token=${encodeURIComponent(token)}&xsec_source=${encodeURIComponent(u.searchParams.get('xsec_source') || 'pc_share')}` : ''
  return { platform: 'xiaohongshu', itemId: id, url: `https://www.xiaohongshu.com/explore/${id}${xsec}` }
}

/**
 * Which work a full link points at: { platform, itemId }, or null. Nothing is
 * requested, so short links (v.douyin.com, xhslink.com) are not recognized here.
 */
export function workFromURL(value) {
  let u
  try { u = new URL(String(value ?? '').trim()) } catch { return null }
  if (!/^https?:$/.test(u.protocol)) return null
  if (isDouyin(u)) {
    const id = douyinId(u)
    return id && /^\d{10,30}$/.test(id) ? { platform: 'douyin', itemId: id } : null
  }
  if (isXhs(u)) {
    const id = xhsId(u)
    return id && /^[a-f\d]{24}$/i.test(id) ? { platform: 'xiaohongshu', itemId: id } : null
  }
  if (u.hostname === 'mp.weixin.qq.com') {
    // An article's ID is derived from its canonical link, exactly as at collection time.
    try { return { platform: 'wechat', itemId: createHash('sha256').update(wechatURL(u.href)).digest('hex').slice(0, 24) } } catch { return null }
  }
  return null
}

/**
 * 原帖身份：同一条作品在分享链、完整链、带参数链下都得到同一个 workId。
 *   xiaohongshu:6aa421eb000000002502fbd1（笔记 ID 统一小写）
 *   douyin:7690933779347359963
 *   wechat:<canonical sha256 前 24 位>
 * 认不出时为空串；短链（xhslink.com、v.douyin.com）要先跟随一次跳转才知道是哪一篇。
 */
export function workIdOf(work) {
  const platform = work?.platform
  const itemId = String(work?.itemId ?? '')
  if (platform === 'xiaohongshu' && /^[a-f\d]{24}$/i.test(itemId)) return `xiaohongshu:${itemId.toLowerCase()}`
  if (platform === 'douyin' && /^\d{10,30}$/.test(itemId)) return `douyin:${itemId}`
  if (platform === 'wechat' && /^[a-f\d]{24}$/i.test(itemId)) return `wechat:${itemId.toLowerCase()}`
  return ''
}
