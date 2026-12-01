import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { analyzeReady, analyzeVideo, parseSrt, readSidecarTranscript } from '../src/analyze/index.js'

const exec = promisify(execFile)

async function makeTinyAudioVideo(ffmpeg, file) {
  await exec(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=black:s=96x160:r=15:d=3',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', file,
  ])
}

async function writeExecScript(file, body) {
  await writeFile(file, body, 'utf8')
  await chmod(file, 0o755)
}

test('parseSrt parses standard SRT cues and ignores invalid timelines', () => {
  const srt = '\uFEFF1\r\n00:00:00,500 --> 00:00:02,100\r\n第一句台词\r\n\r\n2\r\n00:00:02,100 --> 00:00:04,000\r\n第二句﹐带标点\r\n'
  const lines = parseSrt(srt, 5)
  assert.deepEqual(lines, [
    { start: 0.5, end: 2.1, text: '第一句台词' },
    { start: 2.1, end: 4, text: '第二句，带标点' },
  ])
  assert.equal(parseSrt('1\n00:05:00,000 --> 00:05:02,000\n超长\n', 10), null)
})

test('readSidecarTranscript reuses transcript.json, ignores previews and stale files, respects suspect_no_speech', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-sidecar-'))
  try {
    const video = join(dir, 'source.mp4')
    await writeFile(video, 'fake-mp4')
    const jsonPath = join(dir, 'transcript.json')
    await writeFile(jsonPath, JSON.stringify({
      duration: 12,
      preview_seconds: null,
      review_status: 'machine_transcript_unreviewed',
      segments: [
        { start: 0.2, end: 2.4, text: '首先添加素材' },
        { start: 2.4, end: 5.0, text: '再添加背景音乐' },
      ],
    }))
    const reused = await readSidecarTranscript(video, 12)
    assert.equal(reused?.narrationStatus, 'ready')
    assert.equal(reused?.transcript.length, 2)
    assert.equal(reused?.transcript[0].text, '首先添加素材')

    // Preview transcript must not be reused as full transcript
    await writeFile(jsonPath, JSON.stringify({ duration: 12, preview_seconds: 5, segments: [{ start: 0, end: 2, text: '预览' }] }))
    assert.equal(await readSidecarTranscript(video, 12), null)

    // suspect_no_speech returns no-speech without running ASR
    await writeFile(jsonPath, JSON.stringify({ duration: 12, preview_seconds: null, review_status: 'suspect_no_speech', segments: [{ start: 0, end: 5, text: '字幕' }] }))
    assert.deepEqual(await readSidecarTranscript(video, 12), { transcript: [], narrationStatus: 'no-speech' })

    // Stale sidecar older than rewritten video must be skipped
    await writeFile(jsonPath, JSON.stringify({ duration: 12, preview_seconds: null, segments: [{ start: 0, end: 2, text: '旧台词' }] }))
    const oldTime = new Date(Date.now() - 60_000)
    await utimes(jsonPath, oldTime, oldTime)
    const now = new Date()
    await utimes(video, now, now)
    assert.equal(await readSidecarTranscript(video, 12), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('analyzeVideo reuses sidecar transcript.json with zero ASR invocation', async (t) => {
  const ready = await analyzeReady()
  if (!ready.ready) return t.skip('ffmpeg unavailable')
  const dir = await mkdtemp(join(tmpdir(), 'desk-reuse-asr-'))
  try {
    const video = join(dir, 'source.mp4')
    await makeTinyAudioVideo(ready.ffmpeg, video)
    await writeFile(join(dir, 'transcript.json'), JSON.stringify({
      duration: 3,
      preview_seconds: null,
      segments: [{ start: 0.2, end: 2.5, text: '复用已有旁白测试' }],
    }))
    const marker = join(dir, 'asr-called.txt')
    const failAsr = join(dir, 'fail-asr.sh')
    await writeExecScript(failAsr, `#!/bin/sh\necho called > "${marker}"\nexit 1\n`)
    const stages = []
    const out = await analyzeVideo(video, {
      tools: { ...ready, whisperCli: failAsr, whisperCppModel: failAsr, python: failAsr, pythons: [failAsr] },
      onProgress: (p) => stages.push(p.stage),
    })
    assert.equal(out.narrationStatus, 'ready')
    assert.equal(out.transcript.length, 1)
    assert.equal(out.transcript[0].text, '复用已有旁白测试')
    assert.equal(out.shots[0].line, '复用已有旁白测试')
    assert.ok(stages.includes('复用已有旁白'))
    await assert.rejects(() => readFile(marker, 'utf8'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('analyzeVideo prefers whisper.cpp before python fallback and parses progress', async (t) => {
  const ready = await analyzeReady()
  if (!ready.ready) return t.skip('ffmpeg unavailable')
  const dir = await mkdtemp(join(tmpdir(), 'desk-whisper-cpp-'))
  try {
    const video = join(dir, 'clip.mp4')
    await makeTinyAudioVideo(ready.ffmpeg, video)
    const pyMarker = join(dir, 'py-called.txt')
    const fakePy = join(dir, 'fake-py.sh')
    await writeExecScript(fakePy, `#!/bin/sh\necho py > "${pyMarker}"\nexit 1\n`)
    const fakeCpp = join(dir, 'fake-whisper-cli.sh')
    await writeExecScript(fakeCpp, `#!/bin/sh
out=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-of" ]; then out="$2"; shift 2; continue; fi
  shift
done
echo "whisper_full_with_state: progress =  50%" >&2
cat <<'JSON' > "\${out}.json"
{"transcription":[{"offsets":{"from":100,"to":2200},"text":"  Metal GPU 快速转写  "}]}
JSON
exit 0
`)
    const modelFile = join(dir, 'ggml-small.bin')
    await writeFile(modelFile, 'stub')
    const percents = []
    const out = await analyzeVideo(video, {
      tools: { ...ready, whisperCli: fakeCpp, whisperCppModel: modelFile, python: fakePy, pythons: [fakePy] },
      onProgress: (p) => percents.push(p.percent),
    })
    assert.equal(out.narrationStatus, 'ready')
    assert.equal(out.transcript[0].text, 'Metal GPU 快速转写')
    assert.equal(out.shots[0].line, 'Metal GPU 快速转写')
    assert.ok(percents.includes(28))
    await assert.rejects(() => readFile(pyMarker, 'utf8'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('analyzeVideo stops immediately on ASR timeout without retrying subsequent pythons', async (t) => {
  const ready = await analyzeReady()
  if (!ready.ready) return t.skip('ffmpeg unavailable')
  const dir = await mkdtemp(join(tmpdir(), 'desk-asr-timeout-'))
  try {
    const video = join(dir, 'clip.mp4')
    await makeTinyAudioVideo(ready.ffmpeg, video)
    const secondMarker = join(dir, 'second-py-called.txt')
    const slowPy = join(dir, 'slow-py.sh')
    const secondPy = join(dir, 'second-py.sh')
    await writeExecScript(slowPy, '#!/bin/sh\nsleep 5\n')
    await writeExecScript(secondPy, `#!/bin/sh\necho retried > "${secondMarker}"\nexit 0\n`)
    const out = await analyzeVideo(video, {
      tools: { ...ready, whisperCli: '', whisperCppModel: '', python: slowPy, pythons: [slowPy, secondPy] },
      asrTimeoutMs: 150,
    })
    assert.equal(out.narrationStatus, 'failed')
    assert.match(out.narrationReason, /超时/)
    assert.ok(out.shots.length >= 1)
    await assert.rejects(() => readFile(secondMarker, 'utf8'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('analyzeVideo falls through from missing-module python to working python', async (t) => {
  const ready = await analyzeReady()
  if (!ready.ready) return t.skip('ffmpeg unavailable')
  const dir = await mkdtemp(join(tmpdir(), 'desk-asr-fallback-'))
  try {
    const video = join(dir, 'clip.mp4')
    await makeTinyAudioVideo(ready.ffmpeg, video)
    const missingPy = join(dir, 'missing-py.sh')
    const okPy = join(dir, 'ok-py.sh')
    await writeExecScript(missingPy, '#!/bin/sh\necho "ModuleNotFoundError: faster_whisper" >&2\nexit 1\n')
    await writeExecScript(okPy, `#!/bin/sh
echo '{"type":"progress","percent":60}'
echo '{"type":"done","duration":3,"lines":[{"start":0.1,"end":2.0,"text":"回退成功"}]}'
exit 0
`)
    const out = await analyzeVideo(video, {
      tools: { ...ready, whisperCli: '', whisperCppModel: '', python: missingPy, pythons: [missingPy, okPy] },
    })
    assert.equal(out.narrationStatus, 'ready')
    assert.equal(out.transcript[0].text, '回退成功')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
