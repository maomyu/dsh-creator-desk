import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const script = fileURLToPath(new URL('../own-skills/dshdesk-video-build/scripts/screen-edit.mjs', import.meta.url))

test('recorded actions keep their spoken anchors, silent gap and reading hold', t => {
  const dir = mkdtempSync(join(tmpdir(), 'screen-edit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cue = (id, start, end) => ({ id, text: '这里', start, end, show: start, hide: end })
  const cues = [cue(1, 0.9, 1), cue(0, 1.2, 1.5)]
  const chars = cues.map(c => ({ cue: c.id, text: c.text, start: c.start, end: c.end }))
  chars[0].start = 0.99
  const shot = (id, from, until) => ({ id, from, until, sourceIn: 100, sourceOut: 101, anchors: [id] })
  const board = {
    fps: 30, frames: 60, shots: [shot('before', 0, 30), shot('after', 30, 60)],
    marks: [{ name: 'before', phrase: '这里', cue: 1 }, { name: 'after', phrase: '这里', cue: 0 }],
    highlights: ['这里'],
  }
  board.shots[0].move = { lead: 2, push: 8, hold: 12 }
  const output = join(dir, 'edit.json')
  const subtitles = join(dir, 'subs.json')
  const storyboard = join(dir, 'story.json')
  function run() {
    writeFileSync(subtitles, JSON.stringify({ cues, chars }))
    writeFileSync(storyboard, JSON.stringify(board))
    return spawnSync(process.execPath, [script, subtitles, storyboard, output], { encoding: 'utf8' })
  }
  const ok = run()
  assert.equal(ok.status, 0, ok.stderr)
  const result = JSON.parse(readFileSync(output, 'utf8'))
  assert.equal(result.marks.after.start, 1.2)
  assert.equal(result.marks.before.start, 0.99)
  assert.equal(result.cues[0].hide, 1)
  assert.deepEqual(result.shots[0].progress.slice(10), Array(20).fill(1))
  assert.deepEqual(result.shots[0].progress.slice(0, 3), [0, 0, 0])
  assert.ok(result.shots[0].progress[3] > 0 && result.shots[0].progress[3] < 1)
  assert.match(run().stderr, /EEXIST/)

  board.shots[1].anchors = ['before']
  assert.match(run().stderr, /outside shot/)
  board.shots[1].anchors = ['after']
  board.shots[1].id = 'before'
  assert.match(run().stderr, /duplicate shot id/)
  board.shots[1].id = 'after'
  cues[0].end = -8
  assert.match(run().stderr, /invalid speech time/)
})
