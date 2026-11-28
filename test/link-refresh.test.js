import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { isXhsShortLink, xhsNoteId } from '../src/xhs-links.js'

test('a short source can become a full link only with a resolved matching note identity', async t => {
  const root = await mkdtemp(join(tmpdir(), 'desk-short-link-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const desk = new DeskStore(root)
  const from = 'https://xhslink.cn/o/reference'
  const to = 'https://www.xiaohongshu.com/explore/6a1ae02200000000350244d9?xsec_token=verified'
  const other = 'https://www.xiaohongshu.com/explore/6aa421eb000000002502fbd1?xsec_token=other'
  const idea = await desk.addIdea({ text: '短链验收', link: from })
  const d = await desk.openDraft({ ideaId: idea.id })
  await assert.rejects(desk.swapLink(d.id, { from, to }), { code: 'NOT_SAME_NOTE' })
  await assert.rejects(desk.swapLink(d.id, { from, to: other, resolvedFrom: to }), { code: 'NOT_SAME_NOTE' })
  await assert.rejects(desk.swapLink(d.id, { from: 'https://xhslink.cn/o/unrelated', to, resolvedFrom: to }), { code: 'LINK_CHANGED' })
  await desk.swapLink(d.id, { from, to, resolvedFrom: to })
  const updated = await desk.draft(d.id)
  assert.equal(updated.link, to)
  assert.equal(updated.linkHistory[0].url, from)
  await assert.rejects(desk.swapLink(d.id, { from: to, to: other }), { code: 'NOT_SAME_NOTE' })
  assert.equal((await desk.draft(d.id)).link, to)
})

test('note and short-link recognition rejects lookalike hosts and credentials', () => {
  assert.equal(isXhsShortLink('https://www.xhslink.cn/o/a'), true)
  assert.equal(isXhsShortLink('https://xhslink.com/a'), true)
  for (const url of ['https://xhslink.cn.evil.test/o/a', 'https://user@xhslink.cn/o/a', 'file://xhslink.cn/a']) assert.equal(isXhsShortLink(url), false)
  assert.equal(xhsNoteId('https://evilxiaohongshu.com/explore/6a1ae02200000000350244d9'), '')
  assert.equal(xhsNoteId('https://xiaohongshu.com.evil.test/explore/6a1ae02200000000350244d9'), '')
})
