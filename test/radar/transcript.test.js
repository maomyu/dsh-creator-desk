/**
 * 逐字稿：一次详情拿视频地址（计入额度，24 小时内复用），本机识别，文字写回样本。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RadarStore } from '../../src/radar/store.js'
import { playUrlFrom, transcriptBody, transcribeUrl } from '../../src/radar/transcribe/index.js'

const aweme = (id, extra = {}) => ({
  aweme_id: String(id), desc: `作品 ${id}`, create_time: 1794000000,
  author: { sec_uid: 'u' + id, nickname: '作者', follower_count: 1000 },
  statistics: { digg_count: 100, comment_count: 1, collect_count: 1, share_count: 0, play_count: 1 }, ...extra,
})
const PLAY = 'https://v26-web.douyinvod.com/abc/video.mp4?a=1'

async function setup({ play = PLAY } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'radar-asr-'))
  const calls = []
  const hub = {
    dataRequest: async (r) => {
      calls.push(r)
      if (r.path.includes('fetch_one_video')) return { status: 200, payload: { code: 200, data: { aweme_detail: aweme(r.query.aweme_id, { video: { duration: 30000, play_addr: { url_list: play ? [play] : [] } } }) } } }
      return { status: 200, payload: { code: 200, data: { business_data: [aweme(1000000001), aweme(1000000002)].map((aweme_info) => ({ data: { aweme_info } })) } } }
    },
  }
  const store = new RadarStore(directory, { hub: () => hub })
  const runs = []
  store.transcriber = {
    ready: async () => ({ ready: true }),
    run: async (url) => { runs.push(url); return { duration: 30, lines: [{ start: 0, end: 3, text: '睡前花五分钟' }, { start: 3, end: 7, text: '明天早上就有一整瓶冷萃' }] } },
  }
  return { store, calls, runs }
}

test('play_addr is read from a detail payload and only Douyin media hosts are accepted', () => {
  assert.equal(playUrlFrom({ data: { aweme_detail: { video: { play_addr: { url_list: [PLAY] } } } } }), PLAY)
  assert.equal(playUrlFrom({ data: { aweme_detail: { video: { play_addr: { url_list: ['https://evil.example.com/x.mp4'] } } } } }), '')
  assert.equal(playUrlFrom({ data: {} }), '')
  assert.match(transcriptBody([{ start: 65, end: 70, text: '一句' }]), /1:05 一句/)
})

test('transcribing a sample: one detail request inside the budget, text written back, second time free', async () => {
  const { store, calls, runs } = await setup()
  const study = await store.createStudy({ title: '冷萃', budget: 3 })
  const batch = await store.collect({ studyId: study.id, platform: 'douyin', keyword: '冷萃' })
  const ev = batch.items[0].evidenceId
  const r = await store.transcribe({ studyId: study.id, evidenceId: ev })
  assert.equal(r.lines, 2)
  assert.equal(runs[0], PLAY)
  assert.equal(calls.length, 2, 'search + one detail')
  const view = await store.studyView(study.id)
  assert.equal(view.study.used, 2)
  const row = view.samples.find((x) => x.itemId === '1000000001')
  assert.equal(row.availableContent, 'transcript')
  assert.match(row.excerpt, /睡前花五分钟/)
  const again = await store.transcribe({ studyId: study.id, evidenceId: ev })
  assert.equal(again.cached, true)
  assert.equal(calls.length, 2, 'no new request')
  // The saved text is what the desk reads for a breakdown (through __dshViralRadarHost.sample).
  const read = await store.read(batch.id)
  assert.match(read.items.find((x) => x.evidenceId === ev).body, /明天早上就有一整瓶冷萃/)
  // The panel can show the whole transcript, not only the excerpt.
  const full = await store.sampleBody(ev)
  assert.equal(full.availableContent, 'transcript')
  assert.match(full.body, /0:03 明天早上就有一整瓶冷萃/)
  await assert.rejects(store.sampleBody('nope'), { code: 'INVALID_EVIDENCE' })
})

test('without a video address, or at the budget cap, nothing is transcribed', async () => {
  const { store, runs } = await setup({ play: '' })
  const study = await store.createStudy({ title: '冷萃', budget: 2 })
  const batch = await store.collect({ studyId: study.id, platform: 'douyin', keyword: '冷萃' })
  await assert.rejects(store.transcribe({ studyId: study.id, evidenceId: batch.items[0].evidenceId }), { code: 'NO_VIDEO_URL' })
  await assert.rejects(store.transcribe({ studyId: study.id, evidenceId: batch.items[1].evidenceId }), { code: 'BUDGET_REACHED' })
  assert.equal(runs.length, 0)
  store.transcriber.ready = async () => ({ ready: false, reason: '本机没有 ffmpeg。' })
  await assert.rejects(store.transcribe({ studyId: study.id, evidenceId: batch.items[1].evidenceId }), /ffmpeg/)
})

test('the real transcriber refuses non-Douyin addresses before downloading anything', async () => {
  await assert.rejects(transcribeUrl('https://example.com/a.mp4', { tools: { ready: true, ffmpeg: '/bin/false', python: '/bin/false' } }), { code: 'NO_VIDEO_URL' })
})

test('pasted links: ids from full links, short links followed once, other hosts refused', async () => {
  const { itemFromLink } = await import('../../src/radar/adapters.js')
  assert.deepEqual(await itemFromLink('看这条 https://www.douyin.com/video/7690933779347359963 很火'), { platform: 'douyin', itemId: '7690933779347359963', url: 'https://www.douyin.com/video/7690933779347359963' })
  assert.equal((await itemFromLink('https://www.douyin.com/jingxuan?modal_id=7690933779347359963')).itemId, '7690933779347359963')
  assert.equal((await itemFromLink('https://www.xiaohongshu.com/explore/6650a1b2c3d4e5f6a7b8c9d0?xsec_token=x')).itemId, '6650a1b2c3d4e5f6a7b8c9d0')
  const fetcher = async (url) => ({ headers: new Map([['location', 'https://www.iesdouyin.com/share/video/7690933779347359963/?region=CN']]) })
  assert.equal((await itemFromLink('5.12 复制打开抖音 https://v.douyin.com/abcDEF/ 冷萃', { fetcher })).itemId, '7690933779347359963')
  await assert.rejects(itemFromLink('https://example.com/video/123'), { code: 'INVALID_URL' })
})

test('小红书 cn 分享短链保留访问参数，拒绝伪装域名和外站跳转', async () => {
  const { itemFromLink } = await import('../../src/radar/adapters.js')
  const calls = []
  const canonical = 'https://www.xiaohongshu.com/discovery/item/6650a1b2c3d4e5f6a7b8c9d0?xsec_token=SHAREtok123&xsec_source=app_share'
  const fetcher = async (url, options) => { calls.push({ url, redirect: options.redirect }); return { headers: new Map([['location', canonical]]) } }
  const result = await itemFromLink('我做了一个 PPT 四选一生成器 https://xhslink.cn/o/5eAl2eTBySU 复制打开', { fetcher })
  assert.equal(result.url, 'https://www.xiaohongshu.com/explore/6650a1b2c3d4e5f6a7b8c9d0?xsec_token=SHAREtok123&xsec_source=app_share')
  assert.deepEqual(calls, [{ url: 'https://xhslink.cn/o/5eAl2eTBySU', redirect: 'manual' }])
  await assert.rejects(itemFromLink('https://xhslink.cn.evil.example/o/test', { fetcher }), { code: 'INVALID_URL' })
  assert.equal(calls.length, 1)
  await assert.rejects(itemFromLink('https://xhslink.cn/o/test', { fetcher: async () => ({ headers: new Map([['location', 'http://127.0.0.1/private']]) }) }), { code: 'INVALID_URL' })
})
