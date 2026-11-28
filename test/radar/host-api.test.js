/**
 * What other plugins in the host process get from the radar
 * (globalThis.__dshViralRadarHost). 0.2.7: a collected work by its link, and
 * the bytes of its cover or pictures, in memory only. 0.4.0 (version 2): one
 * sample in the desk's shape, a platform transcript charged to the sample's
 * study, 「已拆」 marks, and the old breakdowns and topic cards for migration.
 * Every platform call and every picture download here is a stub; nothing leaves the machine.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalize, imageURL, workFromURL, workIdOf, IMAGE_HOSTS } from '../../src/radar/adapters.js'
import { RadarStore } from '../../src/radar/store.js'
import { exportTopic } from '../../src/radar/topic.js'
import { createHostApi, installHostApi, imageMime, IMAGE_MAX_BYTES, IMAGE_TIMEOUT_MS } from '../../src/radar/host-api.js'

const NOTE = '6aa421eb000000002502fbd1'
const AWEME = '7690933779347359963'
const XHS_IMG = (n) => `https://sns-webpic-qc.xhscdn.com/202611/pic-${n}.jpg`
const DY_COVER = 'https://p3-pc-sign.douyinpic.com/tos-cn-i/cover.jpeg?x-expires=1'

const note = (extra = {}) => ({ id: NOTE, type: 'normal', title: '合成图文笔记', desc: '摘要', liked_count: 9, user: { nickname: '合成作者' }, ...extra })
const aweme = (id, extra = {}) => ({
  aweme_id: String(id), desc: `作品 ${id}`, create_time: 1794000000,
  author: { sec_uid: 'u' + id, nickname: '抖音作者', follower_count: 1000 },
  statistics: { digg_count: 100, comment_count: 1, collect_count: 1, share_count: 0, play_count: 1 }, ...extra,
})
const xhsSearch = (n) => ({ code: 200, data: { data: { items: [{ note: n }] } } })
const xhsDetail = (n) => ({ code: 200, data: { data: [{ note_list: [n], comment_list: [] }] } })
const dySearch = (rows) => ({ code: 200, data: { business_data: rows.map((aweme_info) => ({ data: { aweme_info } })) } })

/* ───────────── 1. addresses kept at collection time ───────────── */

test('小红书：配图地址按 url_size_large → url → original 取，只留平台图片域名上的 https，最多 9 张', () => {
  const images_list = [
    { url_size_large: XHS_IMG(1), url: XHS_IMG('small'), original: XHS_IMG('orig') },
    { url: XHS_IMG(2), original: XHS_IMG('orig') },
    { original: 'https://ci.xiaohongshu.com/pic-3' },
    { url_size_large: 'https://sns-img.rednotecdn.com/pic-4.webp' },
    // Refused: other hosts, look-alikes, userinfo, odd ports, non-http schemes, non-strings.
    { url_size_large: 'https://evil.example.com/a.jpg' },
    { url: 'https://xhscdn.com.evil.example/a.jpg' },
    { url: 'https://evilxhscdn.com/a.jpg' },
    { url: 'https://user:pw@sns-img.xhscdn.com/a.jpg' },
    { url: 'https://sns-img.xhscdn.com:8443/a.jpg' },
    { url: 'ftp://sns-img.xhscdn.com/a.jpg' },
    { url: 'file:///etc/passwd' },
    { url: 42 },
    null,
    {},
    // The first address named wins; a refused one is not replaced by a later field.
    { url_size_large: 'https://evil.example.com/b.jpg', url: XHS_IMG('never') },
  ]
  const row = normalize(xhsDetail(note({ images_list })), { platform: 'xiaohongshu', kind: 'detail', itemId: NOTE }).items[0]
  assert.deepEqual(row.images, [XHS_IMG(1), XHS_IMG(2), 'https://ci.xiaohongshu.com/pic-3', 'https://sns-img.rednotecdn.com/pic-4.webp'])
  assert.equal('cover' in row, false)

  const many = normalize(xhsDetail(note({ images_list: Array.from({ length: 14 }, (_, i) => ({ url: XHS_IMG(i) })) })), { platform: 'xiaohongshu', kind: 'detail', itemId: NOTE }).items[0]
  assert.equal(many.images.length, 9)
  assert.equal(many.images[8], XHS_IMG(8))

  // No pictures, or a field of the wrong shape: the row simply has no `images`, as before 0.2.7.
  for (const extra of [{}, { images_list: [] }, { images_list: 'x' }, { images_list: [{ url: 'https://evil.example.com/a.jpg' }] }]) {
    const plain = normalize(xhsDetail(note(extra)), { platform: 'xiaohongshu', kind: 'detail', itemId: NOTE }).items[0]
    assert.equal('images' in plain, false)
  }
  // The API sometimes lists these CDNs as http: the address is kept as https, never as http.
  assert.deepEqual(normalize(xhsDetail(note({ images_list: [{ url: 'http://sns-webpic-qc.xhscdn.com/202611/pic-h.jpg' }, { url: 'http://evil.example.com/a.jpg' }] })), { platform: 'xiaohongshu', kind: 'detail', itemId: NOTE }).items[0].images, [XHS_IMG('h')])
  // Search rows carry them too when the API lists them.
  assert.deepEqual(normalize(xhsSearch(note({ images_list: [{ url: XHS_IMG(1) }] })), { platform: 'xiaohongshu' }).items[0].images, [XHS_IMG(1)])
})

test('抖音：封面先取 origin_cover 再取 cover，只留平台图片域名', () => {
  const one = (video) => normalize(dySearch([aweme(AWEME, { video })]), { platform: 'douyin' }).items[0]
  assert.equal(one({ origin_cover: { url_list: [DY_COVER, 'https://p9.douyinpic.com/second.jpeg'] }, cover: { url_list: ['https://p3.byteimg.com/small.jpeg'] } }).cover, DY_COVER)
  assert.equal(one({ cover: { url_list: ['https://p3.byteimg.com/small.jpeg'] } }).cover, 'https://p3.byteimg.com/small.jpeg')
  assert.equal(one({ origin_cover: { url_list: [] }, cover: { url_list: ['https://lf3-static.pstatp.com/c.webp'] } }).cover, 'https://lf3-static.pstatp.com/c.webp')
  for (const host of ['douyincdn.com', 'zjcdn.com']) assert.equal(one({ cover: { url_list: [`https://p1.${host}/c.jpeg`] } }).cover, `https://p1.${host}/c.jpeg`)
  for (const video of [
    undefined, {}, { duration: 1000 },
    { origin_cover: { url_list: ['https://evil.example.com/c.jpeg'] } },
    { cover: { url_list: ['https://douyinpic.com.evil.example/c.jpeg'] } },
    { cover: { url_list: ['https://sns-img.xhscdn.com/c.jpeg'] } }, // the other platform's host is not a Douyin cover
    { cover: { url_list: [7] } },
    // The first address named wins; a refused origin_cover is not replaced by cover.
    { origin_cover: { url_list: ['https://evil.example.com/c.jpeg'] }, cover: { url_list: [DY_COVER] } },
  ]) assert.equal('cover' in one(video), false)
  assert.equal('images' in one({ cover: { url_list: [DY_COVER] } }), false)
})

test('图片地址校验：两组域名、https、无账号密码、默认端口', () => {
  assert.deepEqual(IMAGE_HOSTS, {
    xiaohongshu: ['rednotecdn.com', 'xhscdn.com', 'xiaohongshu.com'],
    douyin: ['douyinpic.com', 'byteimg.com', 'douyincdn.com', 'pstatp.com', 'zjcdn.com'],
  })
  assert.equal(imageURL('https://XHSCDN.com/a.jpg'), 'https://xhscdn.com/a.jpg')
  assert.equal(imageURL('https://a.b.douyinpic.com:443/a.jpg'), 'https://a.b.douyinpic.com/a.jpg')
  assert.equal(imageURL(XHS_IMG(1), 'xiaohongshu'), XHS_IMG(1))
  assert.equal(imageURL(XHS_IMG(1), 'douyin'), '')
  assert.equal(imageURL(XHS_IMG(1), 'wechat'), '')
  for (const bad of ['http://sns-img.xhscdn.com/a.jpg', 'https://xhscdn.com.cn/a.jpg', 'https://notxhscdn.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://localhost/a.jpg', 'https://[::1]/a.jpg', 'data:image/png;base64,AAAA', 'javascript:alert(1)', '//sns-img.xhscdn.com/a.jpg', 'sns-img.xhscdn.com/a.jpg', '', null, undefined, 5, {}, 'https://sns-img.xhscdn.com/' + 'a'.repeat(2000)]) {
    assert.equal(imageURL(bad), '', String(bad).slice(0, 60))
  }
})

/* ───────────── 2. topic cards ───────────── */

async function library() {
  const directory = await mkdtemp(join(tmpdir(), 'radar-host-api-'))
  const calls = []
  const long = '完整正文。'.repeat(200) // 1000 字
  const hub = {
    status: async () => ({ services: { tikhub: true } }),
    dataRequest: async (r) => {
      calls.push(r)
      if (r.path.includes('search_notes')) return { status: 200, payload: xhsSearch(note({ type: undefined, images_list: [{ url: XHS_IMG('search') }] })) }
      if (r.path.includes('get_image_note_detail')) return { status: 200, payload: xhsDetail(note({ desc: long, images_list: [{ url_size_large: XHS_IMG(1) }, { url: XHS_IMG(2) }] })) }
      if (r.path.includes('wechat_mp')) return { status: 200, payload: { code: 200, data: { content: { title: '合成文章', content_text: '公众号正文', nick_name: '合成公众号' } } } }
      return { status: 200, payload: dySearch([aweme(AWEME, { video: { duration: 30000, origin_cover: { url_list: [DY_COVER] } } }), aweme('7690933779347359964')]) }
    },
  }
  return { store: new RadarStore(directory, { hub: () => hub }), calls, directory, long }
}

test('旧选题卡：按共享格式导出，带 form 和 spoken 的照带，没有的不凭空补；内部编号不外传', () => {
  const card = { schema: 1, id: 'topic-1', title: '卡', headlines: ['a'], hook: 'h', outline: ['a', 'b'], materials: [], platform: 'douyin', reason: 'r',
    research: { id: 'study-1', title: '冷萃' }, createdAt: '2026-11-10T00:00:00.000Z', fingerprint: 'x', sentTo: { where: 'media-desk' }, studyId: 'study-1', kind: 'topic', body: '…',
    sources: [
      { evidenceId: 'batch-1:1', platform: 'douyin', url: 'https://www.douyin.com/video/1000000001', title: '甲', author: '甲', tags: ['超常 3.2×'], breakdown: null, sampledAt: '2026-11-10T00:00:00.000Z', form: 'video', spoken: true },
      { evidenceId: 'batch-1:2', platform: 'xiaohongshu', url: 'https://www.xiaohongshu.com/explore/' + NOTE, title: '乙', author: '乙', tags: [], breakdown: null, sampledAt: '2026-11-10T00:00:00.000Z', spoken: false },
    ] }
  const out = exportTopic(card)
  assert.deepEqual(Object.keys(out).sort(), ['createdAt', 'headlines', 'hook', 'id', 'materials', 'outline', 'platform', 'reason', 'research', 'schema', 'sources', 'title'])
  assert.deepEqual(Object.keys(out.sources[0]), ['platform', 'url', 'title', 'author', 'tags', 'breakdown', 'sampledAt', 'form', 'spoken'])
  assert.deepEqual(Object.keys(out.sources[1]), ['platform', 'url', 'title', 'author', 'tags', 'breakdown', 'sampledAt', 'spoken'])
  // 0.2.6 及更早存下的卡没有这两个字段：导出时不凭空补。
  const old = { ...card, sources: [{ evidenceId: 'batch-x:1', platform: 'douyin', url: 'https://www.douyin.com/video/1000000001', title: '旧', author: '甲', tags: [], breakdown: null, sampledAt: '2026-11-01T00:00:00.000Z' }] }
  assert.deepEqual(Object.keys(exportTopic(old).sources[0]), ['platform', 'url', 'title', 'author', 'tags', 'breakdown', 'sampledAt'])
})

/* ───────────── 3. source({ url }) ───────────── */

test('source：按链接找样本，取文字最多的那份，带上存下的图片地址', async () => {
  const { store, calls, long } = await library()
  const radar = createHostApi({ store, fetcher: async () => { throw new Error('source must not fetch') } })
  assert.deepEqual(Object.keys(radar).sort(), ['image', 'legacy', 'markBroken', 'refreshLink', 'resolve', 'sample', 'source', 'transcribe', 'version'])
  assert.equal(radar.version, 3)

  // An empty library, and links that were never collected.
  assert.equal(await radar.source({ url: `https://www.xiaohongshu.com/explore/${NOTE}` }), null)

  const study = await store.createStudy({ title: '冷萃', budget: 10 })
  await store.collect({ studyId: study.id, platform: 'douyin', keyword: '冷萃' })
  await store.collect({ studyId: study.id, platform: 'xiaohongshu', keyword: '冷萃' })
  const before = calls.length

  // 小红书：只有搜索摘要时。
  const summary = await radar.source({ url: `https://www.xiaohongshu.com/explore/${NOTE}` })
  assert.deepEqual(summary, { platform: 'xiaohongshu', itemId: NOTE, title: '合成图文笔记', author: '合成作者', form: '', spoken: false, text: '摘要', images: [XHS_IMG('search')], cover: '' })

  // 采过详情后：正文取文字最多的那份，配图取最近一次存下的。
  await store.collect({ studyId: study.id, platform: 'xiaohongshu', kind: 'detail', itemId: NOTE })
  const full = await radar.source({ url: `https://www.xiaohongshu.com/explore/${NOTE}` })
  assert.deepEqual(Object.keys(full), ['platform', 'itemId', 'title', 'author', 'form', 'spoken', 'text', 'images', 'cover'])
  assert.equal(full.text, long)
  assert.equal(full.form, 'image')
  assert.equal(full.spoken, false)
  assert.deepEqual(full.images, [XHS_IMG(1), XHS_IMG(2)])
  assert.equal(full.cover, '')
  // Same work, other spellings of its link: tracking parameters, other paths, upper-case ID.
  for (const url of [
    `https://www.xiaohongshu.com/explore/${NOTE}?xsec_token=abc&xsec_source=pc_search`,
    `https://www.xiaohongshu.com/discovery/item/${NOTE}`,
    `https://xiaohongshu.com/explore/${NOTE.toUpperCase()}`,
    `  https://www.xiaohongshu.com/explore/${NOTE}  `,
  ]) assert.deepEqual(await radar.source({ url }), full, url)

  // 抖音：封面在 cover，没有配图；做过逐字稿后 spoken 为 true，正文是逐字稿。
  const dy = await radar.source({ url: `https://www.douyin.com/video/${AWEME}` })
  assert.deepEqual(dy, { platform: 'douyin', itemId: AWEME, title: `作品 ${AWEME}`, author: '抖音作者', form: 'video', spoken: false, text: '', images: [], cover: DY_COVER })
  await store.update((s) => { for (const b of s.batches) for (const r of b.items) if (r.itemId === AWEME) { r.availableContent = 'transcript'; r.body = '【逐字稿 · 本机识别，可能有错字】\n0:00 第一句口播' } })
  for (const url of [`https://www.douyin.com/video/${AWEME}`, `https://www.douyin.com/jingxuan?modal_id=${AWEME}`, `https://www.iesdouyin.com/share/video/${AWEME}/?region=CN`]) {
    const spoken = await radar.source({ url })
    assert.equal(spoken.spoken, true, url)
    assert.match(spoken.text, /0:00 第一句口播/)
    assert.equal(spoken.cover, DY_COVER)
  }

  // 找不到：别的作品、别的平台上同样的编号、短链接（不发请求去解）、不是链接。
  for (const url of [
    'https://www.douyin.com/video/7690933779347350000',
    `https://www.xiaohongshu.com/explore/${'f'.repeat(24)}`,
    `https://example.com/video/${AWEME}`,
    `https://www.douyin.com/video/${NOTE}`,
    'https://v.douyin.com/abcDEF/',
    'https://mp.weixin.qq.com/s/neverCollected',
    'not a link', '', null, undefined, 42, {},
  ]) assert.equal(await radar.source({ url }), null, String(url))
  assert.equal(await radar.source(), null)
  assert.equal(await radar.source({}), null)
  assert.equal(calls.length, before + 1, 'source never asks the platform for anything')
})

test('source：正文最多 8000 字；老数据没有图片地址也能读；存坏的地址不外传', async () => {
  const { store } = await library()
  const radar = createHostApi({ store })
  const study = await store.createStudy({ title: '冷萃', budget: 10 })
  await store.collect({ studyId: study.id, platform: 'douyin', keyword: '冷萃' })
  await store.collect({ studyId: study.id, platform: 'xiaohongshu', kind: 'detail', itemId: NOTE })
  await store.collect({ studyId: study.id, platform: 'wechat', kind: 'detail', url: 'https://mp.weixin.qq.com/s/abcDEF123' })

  await store.update((s) => { for (const b of s.batches) for (const r of b.items) if (r.itemId === NOTE) r.body = '字'.repeat(8000) + '尾巴'.repeat(500) })
  const capped = await radar.source({ url: `https://www.xiaohongshu.com/explore/${NOTE}` })
  assert.equal(capped.text.length, 8000)
  assert.equal(capped.text.includes('尾'), false)

  // 0.2.6 及更早采的样本：没有 images / cover / form 字段。
  await store.update((s) => { for (const b of s.batches) for (const r of b.items) { delete r.images; delete r.cover; delete r.form; if (r.itemId === AWEME) delete r.body } })
  const oldNote = await radar.source({ url: `https://www.xiaohongshu.com/explore/${NOTE}` })
  assert.deepEqual([oldNote.images, oldNote.cover, oldNote.form], [[], '', ''])
  const oldVideo = await radar.source({ url: `https://www.douyin.com/video/${AWEME}` })
  assert.deepEqual([oldVideo.images, oldVideo.cover, oldVideo.form, oldVideo.text, oldVideo.spoken], [[], '', 'video', '', false])

  // A library file edited by hand cannot make the radar hand out other addresses.
  await store.update((s) => { for (const b of s.batches) for (const r of b.items) {
    if (r.itemId === NOTE) r.images = ['https://evil.example.com/a.jpg', XHS_IMG(7), 5, null, 'http://sns-img.xhscdn.com/plain.jpg', DY_COVER, ...Array.from({ length: 12 }, (_, i) => XHS_IMG(100 + i))]
    if (r.itemId === AWEME) r.cover = 'https://evil.example.com/c.jpg'
  } })
  const cleaned = await radar.source({ url: `https://www.xiaohongshu.com/explore/${NOTE}` })
  assert.equal(cleaned.images.length, 9)
  assert.equal(cleaned.images[0], XHS_IMG(7))
  assert.ok(cleaned.images.every((u) => /^https:\/\/sns-webpic-qc\.xhscdn\.com\//.test(u)))
  assert.equal((await radar.source({ url: `https://www.douyin.com/video/${AWEME}` })).cover, '')
  await store.update((s) => { for (const b of s.batches) for (const r of b.items) if (r.itemId === NOTE) r.images = 'not-a-list' })
  assert.deepEqual((await radar.source({ url: `https://www.xiaohongshu.com/explore/${NOTE}` })).images, [])

  // 公众号文章：按采集时的链接，或同一篇文章带追踪参数的链接。
  const article = await radar.source({ url: 'https://mp.weixin.qq.com/s/abcDEF123' })
  assert.deepEqual(article, { platform: 'wechat', itemId: article.itemId, title: '合成文章', author: '合成公众号', form: '', spoken: false, text: '公众号正文', images: [], cover: '' })
  assert.deepEqual(await radar.source({ url: 'https://mp.weixin.qq.com/s/abcDEF123?from=timeline#rd' }), article)
})

test('workFromURL：只认完整作品链接，不发请求', () => {
  assert.deepEqual(workFromURL(`https://www.douyin.com/video/${AWEME}`), { platform: 'douyin', itemId: AWEME })
  assert.deepEqual(workFromURL(`https://www.xiaohongshu.com/explore/${NOTE}?a=1`), { platform: 'xiaohongshu', itemId: NOTE })
  for (const bad of ['https://v.douyin.com/abc/', 'https://xhslink.com/abc', 'https://www.douyin.com/user/abc', `ftp://www.douyin.com/video/${AWEME}`, 'https://mp.weixin.qq.com/s', '', null]) assert.equal(workFromURL(bad), null, String(bad))
})

/* ───────────── 4. image({ url, signal }) ───────────── */

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9])
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([26, 0, 0, 0]), Buffer.from('WEBPVP8L'), Buffer.from([13, 0, 0, 0, 0x2f, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])])
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1')

/** A stub transport: answers from a table, and records every address it was asked for. */
function transport(table) {
  const requests = []
  const fetcher = async (url, init) => {
    requests.push({ url, init })
    const answer = typeof table === 'function' ? table(url, init) : table[url]
    if (!answer) return new Response('missing', { status: 404 })
    return typeof answer === 'function' ? answer(init) : answer
  }
  return { fetcher, requests }
}
const ok = (bytes, headers = {}) => new Response(bytes, { status: 200, headers })
const moved = (location, status = 302) => new Response(null, { status, headers: location ? { location } : {} })
const store = { sourceByUrl: async () => null }

test('image：只请求两组图片域名上的 https 地址；其余地址不发任何请求', async () => {
  const { fetcher, requests } = transport(() => ok(JPEG))
  const radar = createHostApi({ store, fetcher })
  for (const url of [
    'https://evil.example.com/a.jpg',
    'http://sns-img.xhscdn.com/a.jpg',
    'https://xhscdn.com.evil.example/a.jpg',
    'https://evilxhscdn.com/a.jpg',
    'https://user:pw@sns-img.xhscdn.com/a.jpg',
    'https://sns-img.xhscdn.com:8443/a.jpg',
    'https://127.0.0.1/a.jpg', 'https://169.254.169.254/latest/meta-data', 'https://localhost/a.jpg',
    'file:///etc/passwd', 'data:image/png;base64,AAAA',
    'https://www.douyin.com/video/7690933779347359963', // a page, not a picture host
    'https://v26-web.douyinvod.com/a.mp4', // a video host
    '', null, undefined, 7, {},
  ]) await assert.rejects(radar.image({ url }), { code: 'IMAGE_URL_REFUSED' }, String(url))
  await assert.rejects(radar.image(), { code: 'IMAGE_URL_REFUSED' })
  await assert.rejects(radar.image({}), { code: 'IMAGE_URL_REFUSED' })
  assert.equal(requests.length, 0, 'a refused address is never requested')

  // Every listed domain is accepted, as itself and as a subdomain.
  for (const host of [...IMAGE_HOSTS.xiaohongshu, ...IMAGE_HOSTS.douyin]) {
    for (const url of [`https://${host}/a.jpg`, `https://img.cdn.${host}/a.jpg`]) assert.equal((await radar.image({ url })).mime, 'image/jpeg', url)
  }
  assert.equal(requests.length, 16)
  for (const { init } of requests) {
    assert.equal(init.method, 'GET')
    assert.equal(init.redirect, 'manual')
    assert.equal(init.body, undefined)
    assert.ok(init.signal instanceof AbortSignal)
    assert.equal('cookie' in init.headers, false)
    assert.equal('authorization' in init.headers, false)
  }
})

test('image：按文件头判断类型，只收 JPEG / PNG / WebP', async () => {
  const table = {
    [XHS_IMG('jpg')]: () => ok(JPEG, { 'content-type': 'text/html' }),
    [XHS_IMG('png')]: () => ok(PNG, { 'content-type': 'image/jpeg' }),
    [XHS_IMG('webp')]: () => ok(WEBP),
    [XHS_IMG('gif')]: () => ok(GIF, { 'content-type': 'image/jpeg' }),
    [XHS_IMG('html')]: () => ok(Buffer.from('<!doctype html><title>登录</title>'), { 'content-type': 'image/png' }),
    [XHS_IMG('svg')]: () => ok(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), { 'content-type': 'image/svg+xml' }),
    [XHS_IMG('empty')]: () => ok(Buffer.alloc(0)),
    [XHS_IMG('riff')]: () => ok(Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WAVEfmt ')])),
    [XHS_IMG('gone')]: () => new Response('expired', { status: 403 }),
  }
  const { fetcher } = transport(table)
  const radar = createHostApi({ store, fetcher })
  const jpg = await radar.image({ url: XHS_IMG('jpg') })
  assert.deepEqual(Object.keys(jpg), ['buffer', 'mime'])
  assert.ok(Buffer.isBuffer(jpg.buffer))
  assert.ok(jpg.buffer.equals(JPEG))
  assert.equal(jpg.mime, 'image/jpeg')
  const png = await radar.image({ url: XHS_IMG('png') })
  assert.equal(png.mime, 'image/png', 'the header says JPEG, the bytes say PNG')
  assert.ok(png.buffer.equals(PNG))
  const webp = await radar.image({ url: XHS_IMG('webp') })
  assert.equal(webp.mime, 'image/webp')
  assert.ok(webp.buffer.equals(WEBP))
  for (const name of ['gif', 'html', 'svg', 'empty', 'riff']) await assert.rejects(radar.image({ url: XHS_IMG(name) }), { code: 'IMAGE_TYPE' }, name)
  await assert.rejects(radar.image({ url: XHS_IMG('gone') }), { code: 'IMAGE_UNAVAILABLE' })
  await assert.rejects(radar.image({ url: XHS_IMG('unknown') }), { code: 'IMAGE_UNAVAILABLE' })

  assert.equal(imageMime(JPEG), 'image/jpeg')
  assert.equal(imageMime(PNG), 'image/png')
  assert.equal(imageMime(WEBP), 'image/webp')
  for (const other of [GIF, Buffer.alloc(0), Buffer.from([0xff, 0xd8]), Buffer.from('BM000000'), Buffer.from('%PDF-1.7')]) assert.equal(imageMime(other), '')
})

test('image：跟随重定向，每一跳都要在图片域名内；跳出去的地址不请求', async () => {
  const a = XHS_IMG('a'), b = 'https://sns-img-bd.xhscdn.com/b.jpg', c = 'https://ci.xiaohongshu.com/c.jpg'
  const { fetcher, requests } = transport({
    [a]: () => moved(b, 301),
    [b]: () => moved(c, 307),
    [c]: () => ok(PNG),
    [XHS_IMG('rel')]: () => moved('/202611/pic-a.jpg'),
    [XHS_IMG('out')]: () => moved('https://evil.example.com/steal.jpg'),
    [XHS_IMG('down')]: () => moved('http://sns-img.xhscdn.com/plain.jpg'),
    [XHS_IMG('local')]: () => moved('https://127.0.0.1:443/admin'),
    [XHS_IMG('nowhere')]: () => moved(''),
    [XHS_IMG('loop')]: () => moved(XHS_IMG('loop')),
    // The two platforms' CDNs share operators; a hop between the two groups stays inside the allowed set.
    [XHS_IMG('cross')]: () => moved('https://p3.byteimg.com/x.jpeg'),
    'https://p3.byteimg.com/x.jpeg': () => ok(JPEG),
    'https://evil.example.com/steal.jpg': () => ok(JPEG),
    'http://sns-img.xhscdn.com/plain.jpg': () => ok(JPEG),
  })
  const radar = createHostApi({ store, fetcher })
  assert.equal((await radar.image({ url: a })).mime, 'image/png')
  assert.deepEqual(requests.map((r) => r.url), [a, b, c])
  assert.ok(requests.every((r) => r.init.redirect === 'manual' && r.init.method === 'GET'))

  requests.length = 0
  assert.equal((await radar.image({ url: XHS_IMG('rel') })).mime, 'image/png', 'a relative Location resolves against the current address')
  assert.equal((await radar.image({ url: XHS_IMG('cross') })).mime, 'image/jpeg')

  for (const name of ['out', 'down', 'local', 'nowhere']) {
    requests.length = 0
    await assert.rejects(radar.image({ url: XHS_IMG(name) }), { code: 'IMAGE_URL_REFUSED' }, name)
    assert.deepEqual(requests.map((r) => r.url), [XHS_IMG(name)], `${name}: the target outside the allowed hosts is never requested`)
  }
  requests.length = 0
  await assert.rejects(radar.image({ url: XHS_IMG('loop') }), { code: 'IMAGE_UNAVAILABLE' })
  assert.equal(requests.length, 6, 'at most five redirects are followed')

  // A transport that followed a redirect on its own and ended somewhere else is refused as well.
  const followed = createHostApi({ store, fetcher: async () => ({ status: 200, url: 'https://evil.example.com/final.jpg', headers: new Headers(), body: null, arrayBuffer: async () => JPEG }) })
  await assert.rejects(followed.image({ url: a }), { code: 'IMAGE_URL_REFUSED' })
})

test('image：最大 8 MB——按声明的长度拒收，没有声明时读到超限就停', async () => {
  assert.equal(IMAGE_MAX_BYTES, 8 * 1024 * 1024)
  const exactly = Buffer.concat([JPEG, Buffer.alloc(IMAGE_MAX_BYTES - JPEG.length)])
  let pulled = 0, cancelled = false
  const endless = () => new Response(new ReadableStream({
    pull(controller) { pulled += 1; controller.enqueue(pulled === 1 ? Buffer.concat([JPEG, Buffer.alloc(1024 * 1024 - JPEG.length)]) : new Uint8Array(1024 * 1024)) },
    cancel() { cancelled = true },
  }, { highWaterMark: 0 }), { status: 200 })
  const { fetcher } = transport({
    [XHS_IMG('declared')]: () => ok(JPEG, { 'content-length': String(IMAGE_MAX_BYTES + 1) }),
    [XHS_IMG('edge')]: () => ok(exactly),
    [XHS_IMG('over')]: () => ok(Buffer.concat([exactly, Buffer.from([0])])),
    [XHS_IMG('endless')]: endless,
    // A wrong (too small) declared length does not get more than the cap through.
    [XHS_IMG('lying')]: () => ({ status: 200, headers: new Headers({ 'content-length': '10' }), body: endless().body }),
  })
  const radar = createHostApi({ store, fetcher })
  await assert.rejects(radar.image({ url: XHS_IMG('declared') }), { code: 'IMAGE_TOO_LARGE' })
  const edge = await radar.image({ url: XHS_IMG('edge') })
  assert.equal(edge.buffer.length, IMAGE_MAX_BYTES)
  assert.equal(edge.mime, 'image/jpeg')
  await assert.rejects(radar.image({ url: XHS_IMG('over') }), { code: 'IMAGE_TOO_LARGE' })

  await assert.rejects(radar.image({ url: XHS_IMG('endless') }), { code: 'IMAGE_TOO_LARGE' })
  assert.ok(pulled >= 9 && pulled <= 11, `stopped right after the cap (pulled ${pulled} MB)`)
  assert.equal(cancelled, true, 'the rest of the body is dropped')
  pulled = 0; cancelled = false
  await assert.rejects(radar.image({ url: XHS_IMG('lying') }), { code: 'IMAGE_TOO_LARGE' })
  assert.ok(pulled <= 11)

  // A body without a stream (older transports) is checked as a whole.
  const whole = createHostApi({ store, maxBytes: 64, fetcher: async () => ({ status: 200, headers: new Headers(), arrayBuffer: async () => new Uint8Array(65) }) })
  await assert.rejects(whole.image({ url: XHS_IMG(1) }), { code: 'IMAGE_TOO_LARGE' })
})

test('image：15 秒超时；调用方取消立刻停；网络错误不外露细节', async () => {
  assert.equal(IMAGE_TIMEOUT_MS, 15_000)
  const seen = []
  // Honours the signal, like fetch does.
  const hanging = (url, init) => new Promise((_, reject) => {
    seen.push(init.signal)
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })), { once: true })
  })
  const slow = createHostApi({ store, fetcher: hanging, timeoutMs: 40 })
  const started = Date.now()
  await assert.rejects(slow.image({ url: XHS_IMG(1) }), { code: 'IMAGE_TIMEOUT' })
  assert.ok(Date.now() - started < 2000)
  assert.equal(seen[0].aborted, true, 'the request itself is cancelled at the deadline')

  // A transport that ignores the signal still cannot hold the caller past the deadline.
  const deaf = createHostApi({ store, fetcher: () => new Promise(() => {}), timeoutMs: 40 })
  await assert.rejects(deaf.image({ url: XHS_IMG(1) }), { code: 'IMAGE_TIMEOUT' })

  // The deadline covers the body as well as the headers.
  const stalled = createHostApi({ store, timeoutMs: 40, fetcher: async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(JPEG) } }), { status: 200 }) })
  await assert.rejects(stalled.image({ url: XHS_IMG(1) }), { code: 'IMAGE_TIMEOUT' })

  // The caller's signal: already aborted → nothing is requested; aborted midway → stops.
  const { fetcher, requests } = transport(() => ok(JPEG))
  const radar = createHostApi({ store, fetcher })
  await assert.rejects(radar.image({ url: XHS_IMG(1), signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(requests.length, 0)
  const control = new AbortController()
  const pending = createHostApi({ store, fetcher: hanging }).image({ url: XHS_IMG(1), signal: control.signal })
  setTimeout(() => control.abort(), 20)
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(seen.at(-1).aborted, true)
  // A finished call leaves no listener behind on the caller's signal.
  const reused = new AbortController()
  assert.equal((await radar.image({ url: XHS_IMG(1), signal: reused.signal })).mime, 'image/jpeg')
  assert.equal(reused.signal.aborted, false)

  const broken = createHostApi({ store, fetcher: async () => { throw new TypeError('fetch failed: getaddrinfo ENOTFOUND secret-internal-name') } })
  await assert.rejects(broken.image({ url: XHS_IMG(1) }), (error) => error.code === 'IMAGE_UNAVAILABLE' && !/secret-internal-name/.test(error.message))
})

test('image 和 source 不写任何文件', async () => {
  const { store: real, directory } = await library()
  const study = await real.createStudy({ title: '冷萃', budget: 5 })
  await real.collect({ studyId: study.id, platform: 'xiaohongshu', kind: 'detail', itemId: NOTE })
  const listing = async () => (await readdir(directory, { recursive: true })).sort()
  const before = await listing()
  const cwdBefore = (await readdir(process.cwd())).sort()
  const { fetcher } = transport(() => ok(PNG))
  const radar = createHostApi({ store: real, fetcher })
  const work = await radar.source({ url: `https://www.xiaohongshu.com/explore/${NOTE}` })
  for (const url of work.images) assert.equal((await radar.image({ url })).mime, 'image/png')
  assert.deepEqual(await listing(), before)
  assert.deepEqual((await readdir(process.cwd())).sort(), cwdBefore)
})

test('image：用 Node 自带的 fetch 走一遍（本机回环服务，不出本机）——手动跟随重定向、流式限长、超时都按真实行为生效', async (t) => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push({ method: req.method, path: req.url, headers: req.headers })
    if (req.url === '/a.jpg') { res.writeHead(302, { location: 'https://sns-img-bd.xhscdn.com/b.png' }); return res.end() }
    if (req.url === '/b.png') { res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG.length }); return res.end(PNG) }
    if (req.url === '/out.jpg') { res.writeHead(301, { location: 'https://evil.example.com/steal.jpg' }); return res.end() }
    if (req.url === '/declared.jpg') { res.writeHead(200, { 'content-length': IMAGE_MAX_BYTES + 1 }); return res.end() }
    if (req.url === '/endless.jpg') {
      // No declared length: the body just keeps coming.
      res.writeHead(200, { 'content-type': 'image/jpeg' })
      res.write(JPEG)
      const chunk = Buffer.alloc(256 * 1024)
      const more = () => { while (!res.destroyed && res.write(chunk)); if (!res.destroyed) res.once('drain', more) }
      return more()
    }
    if (req.url === '/silent.jpg') return // never answers
    res.writeHead(404); res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const local = `http://127.0.0.1:${server.address().port}`
  // The picture hosts are stood in for by the loopback server; everything else is the real fetch.
  const fetcher = async (url, init) => {
    const r = await fetch(local + new URL(url).pathname, init)
    return { status: r.status, headers: r.headers, body: r.body, url }
  }
  const radar = createHostApi({ store, fetcher })

  const got = await radar.image({ url: 'https://sns-webpic-qc.xhscdn.com/a.jpg' })
  assert.equal(got.mime, 'image/png')
  assert.ok(got.buffer.equals(PNG))
  assert.deepEqual(seen.map((r) => [r.method, r.path]), [['GET', '/a.jpg'], ['GET', '/b.png']])
  assert.equal('cookie' in seen[0].headers, false)

  seen.length = 0
  await assert.rejects(radar.image({ url: 'https://sns-webpic-qc.xhscdn.com/out.jpg' }), { code: 'IMAGE_URL_REFUSED' })
  assert.deepEqual(seen.map((r) => r.path), ['/out.jpg'], 'the redirect was not followed by fetch itself')

  await assert.rejects(radar.image({ url: 'https://p3.douyinpic.com/declared.jpg' }), { code: 'IMAGE_TOO_LARGE' })
  const started = Date.now()
  await assert.rejects(radar.image({ url: 'https://p3.douyinpic.com/endless.jpg' }), { code: 'IMAGE_TOO_LARGE' })
  assert.ok(Date.now() - started < 10_000)
  await assert.rejects(radar.image({ url: 'https://p3.douyinpic.com/missing.jpg' }), { code: 'IMAGE_UNAVAILABLE' })

  const quick = createHostApi({ store, fetcher, timeoutMs: 150 })
  await assert.rejects(quick.image({ url: 'https://p3.douyinpic.com/silent.jpg' }), { code: 'IMAGE_TIMEOUT' })
  const control = new AbortController()
  setTimeout(() => control.abort(), 50)
  await assert.rejects(radar.image({ url: 'https://p3.douyinpic.com/silent.jpg', signal: control.signal }), { name: 'AbortError' })
})

/* ───────────── 5. the global ───────────── */

test('__dshViralRadarHost：装上时可用，卸载时清掉，不误删后来装上的', async () => {
  delete globalThis.__dshViralRadarHost
  const disposers = []
  const ctx = { effect: (fn) => { disposers.push(fn()) } }
  const api = installHostApi(ctx, { store })
  assert.equal(globalThis.__dshViralRadarHost, api)
  assert.deepEqual(Object.keys(api).sort(), ['image', 'legacy', 'markBroken', 'refreshLink', 'resolve', 'sample', 'source', 'transcribe', 'version'])
  assert.equal(api.version, 3)
  for (const fn of ['source', 'image', 'sample', 'transcribe', 'markBroken', 'legacy']) assert.equal(typeof api[fn], 'function', fn)
  assert.equal(await api.source({ url: 'https://www.douyin.com/video/7690933779347359963' }), null)
  assert.equal(disposers.length, 1)
  disposers[0]()
  assert.equal('__dshViralRadarHost' in globalThis, false)

  // A reload installs the new one before the old one is disposed: the old disposer leaves it alone.
  const first = installHostApi(ctx, { store })
  const second = installHostApi(ctx, { store })
  assert.notEqual(first, second)
  disposers[1]()
  assert.equal(globalThis.__dshViralRadarHost, second)
  disposers[2]()
  assert.equal('__dshViralRadarHost' in globalThis, false)
})

/* ───────────── refreshLink（工作台 0.5）───────────── */

test('小红书换新链接：同一篇才换；已有带令牌的副本不花钱；没有就按标题搜一次；搜不到说明原因', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radar-refresh-'))
  const calls = []
  // TikHub's search hands out an xsec_token per note; the detail endpoints do not.
  const hub = {
    status: async () => ({ services: { tikhub: true } }),
    dataRequest: async (r) => {
      calls.push(r)
      if (r.path.includes('search_notes')) return { status: 200, payload: xhsSearch(note({ xsec_token: 'ABtok' + calls.length + '_xyz=' })) }
      return { status: 200, payload: xhsDetail(note()) }
    },
  }
  const store = new RadarStore(directory, { hub: () => hub })
  const api = createHostApi({ store })
  // A note collected before 0.4.1: no token on its link.
  await store.collect({ platform: 'xiaohongshu', kind: 'detail', itemId: NOTE, noteType: 'image' })
  const bare = 'https://www.xiaohongshu.com/explore/' + NOTE
  // Searching by title finds the same note with a token: the new link is kept on every copy.
  const before = calls.length
  const searched = await api.refreshLink({ url: bare, title: '合成图文笔记' })
  assert.equal(searched.cached, false)
  assert.match(searched.url, new RegExp(`/explore/${NOTE}\\?xsec_token=`))
  assert.equal(calls.length, before + 1, 'one search')
  assert.ok(calls.at(-1).path.includes('search_notes'))
  assert.equal(calls.at(-1).query.keyword, '合成图文笔记')
  // Now a copy has the token: the next ask is free.
  const again = await api.refreshLink({ url: bare })
  assert.equal(again.cached, true)
  assert.equal(again.url, searched.url)
  assert.equal(calls.length, before + 1, 'no second request')
  // force: the token went stale, search again.
  await api.refreshLink({ url: searched.url, force: true })
  assert.equal(calls.length, before + 2)
  // A different note is never swapped in.
  const other = 'ffffffffffffffffffffffff'
  const miss = await api.refreshLink({ url: 'https://www.xiaohongshu.com/explore/' + other, title: '合成图文笔记' })
  assert.equal(miss.url, '')
  assert.match(miss.reason, /没搜到同一篇/)
  const noTitle = await api.refreshLink({ url: 'https://www.xiaohongshu.com/explore/' + 'e'.repeat(24) })
  assert.match(noTitle.reason, /不知道这篇笔记的标题/)
  // 原帖身份（B）：结果带回 workId，搜到的另一篇也不会被当成同一篇。
  assert.equal(searched.workId, `xiaohongshu:${NOTE}`)
  assert.equal(again.workId, `xiaohongshu:${NOTE}`)
  assert.equal(miss.workId, `xiaohongshu:${other}`)
  assert.equal(noTitle.workId, 'xiaohongshu:' + 'e'.repeat(24))
  // 调用方给的 workId 和链接不是同一篇：直接拒绝，不发平台请求。
  const beforeMismatch = calls.length
  await assert.rejects(api.refreshLink({ url: bare, title: '合成图文笔记', workId: `xiaohongshu:${other}` }), { code: 'WORK_MISMATCH' })
  await assert.rejects(api.refreshLink({ url: bare, title: '合成图文笔记', workId: `douyin:${AWEME}` }), { code: 'WORK_MISMATCH' })
  assert.equal(calls.length, beforeMismatch, '身份不符不产生平台请求')
  await assert.rejects(api.refreshLink({ url: 'https://www.douyin.com/video/' + AWEME }), { code: 'INVALID_URL' })
})

test('workIdOf：同一条作品的各种链接写法同一个 workId，抖音和公众号也各有身份', () => {
  const work = (url) => workIdOf(workFromURL(url))
  for (const url of [
    `https://www.xiaohongshu.com/explore/${NOTE}`,
    `https://www.xiaohongshu.com/discovery/item/${NOTE.toUpperCase()}?xsec_token=SHAREtok&xsec_source=app_share`,
    `https://www.xiaohongshu.com/explore/${NOTE}?xsec_token=ABtok_1_xyz%3D`,
  ]) assert.equal(work(url), `xiaohongshu:${NOTE}`, url)
  assert.notEqual(work(`https://www.xiaohongshu.com/explore/${'f'.repeat(24)}`), `xiaohongshu:${NOTE}`)
  assert.equal(work(`https://www.douyin.com/video/${AWEME}`), `douyin:${AWEME}`)
  assert.equal(work(`https://www.douyin.com/jingxuan?modal_id=${AWEME}`), `douyin:${AWEME}`)
  assert.equal(work('https://www.douyin.com/video/123'), '', '抖音作品 ID 至少 10 位')
  assert.equal(work('https://example.com/x'), '')
})
