/**
 * 原帖身份（B · 收尾执行清单）：同一条作品只有一个稳定的 workId；
 * 原始分享链和完整落地链都留着；雷达换链只认同一个 workId，
 * 另一篇笔记要拒绝并保留旧链接；旧稿没有 origins 也能读、能升级。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { Making } from '../src/making.js'
import { refreshSourceLink } from '../src/origin-refresh.js'
import { draftOrigin, draftWorkId, originWorkIds, recordOrigin, refreshedWork } from '../src/work-identity.js'
import { linkWorkId, workIdFor } from '../src/source-link.js'

const NOTE = '6a1ae02200000000350244d9'
const OTHER = '6aa421eb000000002502fbd1'
const WORK = `xiaohongshu:${NOTE}`
const SHORT = 'https://xhslink.cn/o/fixture'
const LANDING = `https://www.xiaohongshu.com/explore/${NOTE}?xsec_token=SHAREtok%3D&xsec_source=app_share`
const REFRESHED = `https://www.xiaohongshu.com/explore/${NOTE}?xsec_token=NEWtok&xsec_source=pc_search`
const OTHER_URL = `https://www.xiaohongshu.com/explore/${OTHER}?xsec_token=OTHERtok`

test('workId 规则：同一条作品的各种链接写法同一个 workId，另一篇不同，短链展开前认不出', () => {
  assert.equal(workIdFor('xiaohongshu', NOTE), WORK)
  assert.equal(workIdFor('xiaohongshu', NOTE.toUpperCase()), WORK, 'ID 大小写不影响身份')
  assert.equal(workIdFor('douyin', '7400000000000000001'), 'douyin:7400000000000000001')
  assert.equal(workIdFor('xiaohongshu', 'not-a-note'), '')
  assert.equal(workIdFor('douyin', '123'), '', '抖音作品 ID 至少 10 位')
  for (const url of [
    `https://www.xiaohongshu.com/explore/${NOTE}`,
    `https://www.xiaohongshu.com/discovery/item/${NOTE.toUpperCase()}`,
    `https://www.xiaohongshu.com/explore/${NOTE}?xsec_token=tok&xsec_source=pc_search`,
  ]) assert.equal(linkWorkId(url), WORK, url)
  assert.equal(linkWorkId(`https://www.xiaohongshu.com/explore/${OTHER}`), `xiaohongshu:${OTHER}`)
  assert.equal(linkWorkId('https://www.douyin.com/jingxuan?modal_id=7400000000000000001'), 'douyin:7400000000000000001')
  assert.equal(linkWorkId('https://www.douyin.com/video/7400000000000000001'), 'douyin:7400000000000000001')
  assert.equal(linkWorkId(SHORT), '', '分享短链展开前不知道是哪一篇')
  assert.equal(linkWorkId('https://example.com/x'), '')
})

test('记出处：短链直接保存，已知作品身份随完整链接保留', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-origin-identity-'))
  try {
    const desk = new DeskStore(directory)
    const draft = await desk.openDraft({ title: '原帖身份', platform: 'xiaohongshu' })
    const making = new Making({ desk, directory })
    const request = { draftId: draft.id, platform: 'xiaohongshu' }
    const short = await making.registerOriginalLink({ ...request, url: SHORT })
    assert.equal(short.available, false)
    assert.equal(short.url, SHORT)
    assert.equal(draftWorkId(await desk.draft(draft.id), 'xiaohongshu'), '')
    const result = await making.registerOriginalLink({ ...request, url: LANDING })
    assert.equal(result.available, false)
    const saved = await desk.draft(draft.id)
    const origin = saved.origins.xiaohongshu
    assert.ok(origin)
    assert.equal(origin.workId, WORK)
    assert.equal(origin.shareUrl, LANDING)
    assert.equal(origin.url, LANDING)
    assert.equal(origin.source, 'link')
    assert.ok(origin.collectedAt, '第一次收下的时间')
    assert.equal(saved.referenceLinks.xiaohongshu, LANDING)
    assert.equal(saved.refs.xiaohongshu, undefined)
    assert.equal(draftWorkId(saved, 'xiaohongshu'), WORK)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('同一作品换链接成功：落地链更新，分享链和采集时间不动，旧链接进历史', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-origin-same-'))
  try {
    const desk = new DeskStore(directory)
    const draft = await desk.openDraft({ title: '换链', platform: 'xiaohongshu' })
    const at = new Date().toISOString()
    await desk.update((state) => {
      const d = state.drafts.find((row) => row.id === draft.id)
      d.referenceLinks = { xiaohongshu: LANDING }
      d.refs = { xiaohongshu: { sourceUrl: LANDING, shots: [{ start: 0, end: 1, path: '/tmp/a.jpg' }], kind: 'images' } }
      recordOrigin(d, 'xiaohongshu', { shareUrl: SHORT, url: LANDING, source: 'share', at })
      return d
    })
    await desk.swapLink(draft.id, { from: LANDING, to: REFRESHED, note: '重新搜到' })
    const saved = await desk.draft(draft.id)
    const origin = saved.origins.xiaohongshu
    assert.equal(origin.workId, WORK, '还是同一条作品')
    assert.equal(origin.url, REFRESHED)
    assert.equal(origin.shareUrl, SHORT, '原始分享链不被落地链顶掉')
    assert.equal(origin.collectedAt, at, '采集时间不动')
    assert.equal(origin.history[0].url, LANDING, '换下来的落地链进历史')
    assert.equal(origin.history[0].note, '重新搜到')
    assert.equal(saved.referenceLinks.xiaohongshu, REFRESHED)
    assert.equal(saved.refs.xiaohongshu.sourceUrl, REFRESHED)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('另一篇笔记拒绝换链，旧链接和旧身份原样保留', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-origin-other-'))
  try {
    const desk = new DeskStore(directory)
    const draft = await desk.openDraft({ title: '拒绝另一篇', platform: 'xiaohongshu' })
    await desk.update((state) => {
      const d = state.drafts.find((row) => row.id === draft.id)
      d.referenceLinks = { xiaohongshu: REFRESHED }
      recordOrigin(d, 'xiaohongshu', { shareUrl: SHORT, url: REFRESHED, source: 'share' })
      return d
    })
    const before = await desk.draft(draft.id)
    await assert.rejects(desk.swapLink(draft.id, { from: REFRESHED, to: OTHER_URL }), { code: 'NOT_SAME_NOTE' })
    const after = await desk.draft(draft.id)
    assert.equal(after.referenceLinks.xiaohongshu, REFRESHED, '旧链接没被换成另一篇')
    assert.deepEqual(after.origins, before.origins, '原帖身份原样保留')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('雷达刷新只认同一个 workId：同作品接受；另一篇拒绝且旧链接保留', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-origin-radar-'))
  try {
    const desk = new DeskStore(directory)
    const draft = await desk.openDraft({ title: '雷达换链', platform: 'xiaohongshu' })
    await desk.update((state) => {
      const d = state.drafts.find((row) => row.id === draft.id)
      d.referenceLinks = { xiaohongshu: LANDING }
      recordOrigin(d, 'xiaohongshu', { shareUrl: SHORT, url: LANDING, source: 'share' })
      return d
    })

    const asked = []
    const radar = {
      version: 3,
      refreshLink: async (input) => { asked.push(input); return { url: REFRESHED, workId: WORK, itemId: NOTE, cached: false } },
    }
    const fresh = await refreshSourceLink({ desk, radar, id: draft.id, url: LANDING, title: '原图文' })
    assert.equal(fresh.url, REFRESHED)
    assert.equal(asked.length, 1)
    assert.equal(asked[0].workId, WORK, '去雷达换链时带上这篇稿子的 workId')

    const wrong = { version: 3, refreshLink: async () => ({ url: OTHER_URL, workId: `xiaohongshu:${OTHER}`, itemId: OTHER }) }
    await assert.rejects(refreshSourceLink({ desk, radar: wrong, id: draft.id, url: REFRESHED, title: '原图文' }), { code: 'NOT_SAME_NOTE' })
    const kept = await desk.draft(draft.id)
    assert.equal(kept.referenceLinks.xiaohongshu, REFRESHED, '旧链接保留')
    assert.equal(kept.origins.xiaohongshu.workId, WORK)
    assert.equal(kept.origins.xiaohongshu.url, REFRESHED)
    assert.equal(kept.origins.xiaohongshu.shareUrl, SHORT)
    // 雷达只给 url（旧版）时按链接认作品身份，同样拒绝另一篇。
    const legacyRadar = { version: 3, refreshLink: async () => ({ url: OTHER_URL }) }
    await assert.rejects(refreshSourceLink({ desk, radar: legacyRadar, id: draft.id, url: REFRESHED }), { code: 'NOT_SAME_NOTE' })
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('旧稿没有 origins：从原字段认出 workId，换链后补上身份并留着旧链接', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-origin-legacy-'))
  try {
    const desk = new DeskStore(directory)
    const draft = await desk.openDraft({ title: '旧稿', platform: 'xiaohongshu' })
    await desk.update((state) => {
      const d = state.drafts.find((row) => row.id === draft.id)
      delete d.origins
      d.referenceLinks = { xiaohongshu: LANDING }
      d.link = LANDING
      return d
    })
    const legacy = await desk.draft(draft.id)
    assert.equal(draftWorkId(legacy, 'xiaohongshu'), WORK, '旧字段反推出同一个 workId')
    assert.equal(draftOrigin(legacy, 'xiaohongshu').legacy, true)
    assert.equal(draftOrigin(legacy, 'xiaohongshu').shareUrl, '', '旧数据没存过分享链就不编')
    assert.deepEqual([...originWorkIds(legacy)], [WORK])

    await desk.swapLink(draft.id, { from: LANDING, to: REFRESHED, note: '重新搜到' })
    const saved = await desk.draft(draft.id)
    assert.equal(saved.origins.xiaohongshu.workId, WORK, '换一次链接就补上身份')
    assert.equal(saved.origins.xiaohongshu.url, REFRESHED)
    assert.equal(saved.origins.xiaohongshu.history[0].url, LANDING, '旧链接没丢')
    assert.equal(saved.referenceLinks.xiaohongshu, REFRESHED)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('换链验收：同一 workId 接受，另一篇拒绝，认不出作品也不替换', () => {
  assert.equal(refreshedWork(WORK, { url: REFRESHED }).ok, true)
  assert.equal(refreshedWork(WORK, { url: REFRESHED, workId: WORK }).ok, true)
  assert.equal(refreshedWork(WORK, { url: OTHER_URL }).code, 'NOT_SAME_NOTE')
  assert.equal(refreshedWork(WORK, { url: OTHER_URL, workId: `xiaohongshu:${OTHER}` }).code, 'NOT_SAME_NOTE')
  assert.equal(refreshedWork(WORK, { url: 'https://xhslink.cn/o/plain' }).code, 'WORK_UNKNOWN')
  assert.equal(refreshedWork('', { url: REFRESHED }).code, 'WORK_UNKNOWN')
})
