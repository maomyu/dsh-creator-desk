import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectBuild } from '../src/studios/video/src/project-production.js'

test('独立工程同时有旧清单和新版时先列选项，只对选中的版本询价', async t => {
  const path = await mkdtemp(join(tmpdir(), 'project-run-choice-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  await mkdir(join(path, 'revisions'))
  const files = ['render.svrun', 'revisions/opening04.svrun']
  for (const file of files) await writeFile(join(path, file), '<svrun version="1"/>')
  const object = { id: 'film', title: '后段实录', path }
  const requests = []
  const api = { async remakeQuote(input) { requests.push(input); return { canBuild: false } } }
  const quote = run => projectBuild({}, object, { op: 'quote', run }, 'session', api)

  const choices = await quote()
  assert.equal(choices.canBuild, false)
  assert.deepEqual(choices.runs.toSorted(), files.toSorted())
  const options = choices.decision.questions[0].options
  assert.deepEqual(options.map(option => option.label.split(' · ').at(-1)).toSorted(), ['opening04.svrun', 'render.svrun'])
  assert.deepEqual(requests, [])
  await quote('revisions/opening04.svrun')
  assert.deepEqual(requests, [{ project: path, run: 'revisions/opening04.svrun' }])
})
