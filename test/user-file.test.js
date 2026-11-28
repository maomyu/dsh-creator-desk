/**
 * 用户发到对话里的文件：模型只拿到附件 id（`sha256:<64 位十六进制>`），没有路径。
 * DSH 按内容哈希存在数据目录的 attachments/v1 下，这里把它解析回真实文件。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { attachmentRoots, resolveUserFile } from '../src/user-file.js'

const HASH = 'b48b5945fe19a1d9d6057f41c50b0f31315609462c88834555b81a9bd2928eb1'
const HEAD = HASH.slice(0, 2)

async function store({ named = true, object = true } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'user-file-'))
  const v1 = join(home, 'attachments', 'v1')
  if (object) {
    await mkdir(join(v1, 'file-objects', HEAD), { recursive: true })
    await writeFile(join(v1, 'file-objects', HEAD, HASH), 'mp4-bytes')
  }
  if (named) {
    await mkdir(join(v1, 'files', HEAD, HASH), { recursive: true })
    await writeFile(join(v1, 'files', HEAD, HASH, 'mine.mp4'), 'mp4-bytes')
  }
  return home
}

test('附件 id 解析成带原来名字的本机文件', async () => {
  const home = await store()
  const found = await resolveUserFile(`sha256:${HASH}`, { dataRoots: [home] })
  assert.equal(found.name, 'mine.mp4')
  assert.equal(found.bytes, 9)
  assert.ok(found.path.endsWith(join('files', HEAD, HASH, 'mine.mp4')))
})

test('裸哈希也认；名字目录不在时退到 file-objects', async () => {
  const home = await store({ named: false })
  const found = await resolveUserFile(HASH, { dataRoots: [home] })
  assert.ok(found.path.endsWith(join('file-objects', HEAD, HASH)))
})

test('只有 objects 的图片也认（老的图片附件）', async () => {
  const home = await mkdtemp(join(tmpdir(), 'user-file-'))
  const v1 = join(home, 'attachments', 'v1')
  await mkdir(join(v1, 'objects', HEAD), { recursive: true })
  await writeFile(join(v1, 'objects', HEAD, HASH), 'png-bytes')
  const found = await resolveUserFile(`sha256:${HASH}`, { dataRoots: [home] })
  assert.ok(found.path.includes(join('objects', HEAD, HASH)))
})

test('本机路径照旧：存在就用，不存在直接说', async () => {
  const home = await mkdtemp(join(tmpdir(), 'user-file-'))
  const file = join(home, 'a.png')
  await writeFile(file, 'x')
  assert.equal((await resolveUserFile(file)).path, file)
  await assert.rejects(() => resolveUserFile(join(home, 'gone.png')), (e) => e.code === 'NOT_FOUND')
})

test('不是附件 id 也不是路径：说清楚该怎么办', async () => {
  await assert.rejects(() => resolveUserFile('随便一串'), (e) => e.code === 'BAD_FILE' && /发到当前对话/.test(e.message))
  await assert.rejects(() => resolveUserFile(''), (e) => e.code === 'NO_FILE')
})

test('附件已经被清理：提示重新发一次，不要只说找不到', async () => {
  const home = await mkdtemp(join(tmpdir(), 'user-file-'))
  await assert.rejects(
    () => resolveUserFile(`sha256:${HASH}`, { dataRoots: [home] }),
    (e) => e.code === 'ATTACHMENT_GONE' && /重新发/.test(e.message),
  )
})

test('没给根时也有默认候选（数据目录、DSH_HOME、~/.dsh）', () => {
  const roots = attachmentRoots(['/tmp/x'])
  assert.ok(roots.includes(join('/tmp/x', 'attachments', 'v1')))
  assert.ok(roots.some((r) => r.endsWith(join('.dsh', 'attachments', 'v1'))))
})
