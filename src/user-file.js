/**
 * 用户在对话里发的文件：DSH 交给模型的是附件 id（`sha256:<64 位十六进制>`）和文件名，**不是路径**。
 * 所以「使用对话附件的本机路径」这句指引在实际对话里是空的——模型手里没有路径可填。
 *
 * 文件其实就在本机：DSH 按内容哈希存放在数据目录下
 *
 *   attachments/v1/file-objects/<前两位>/<其余>      原文件（视频、音频、文档）
 *   attachments/v1/files/<前两位>/<其余>/<原文件名>   同一个文件的硬链接，带原来的名字
 *   attachments/v1/objects/<前两位>/<其余>            图片
 *
 * 这里把这几种写法（附件 id、裸哈希、本机路径）统一解析成一个真实存在的路径，
 * 工具就能像读本机文件一样读它。找不到时给一句能照着做的提示，而不是「路径不对」。
 */
import { isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'
import { readdir, stat } from 'node:fs/promises'

const HASH = /^(?:sha256[:-])?([a-f0-9]{64})$/i
const URL_LIKE = /^attachment:\/\//i

/** 附件库的几个候选根：数据目录的 attachments/v1（插件自己目录的上一级就是数据目录）。 */
export function attachmentRoots(dataRoots = []) {
  const roots = []
  for (const root of [...dataRoots, process.env.DSH_HOME, join(homedir(), '.dsh')]) {
    if (typeof root === 'string' && root) roots.push(join(root, 'attachments', 'v1'))
  }
  return [...new Set(roots)]
}

async function isFile(path) {
  const info = await stat(path).catch(() => null)
  return Boolean(info?.isFile() && info.size > 0) ? info : null
}

/** `<库>/files/<两位>/<其余>/<名字>` 里的那个文件：优先它，因为带着原来的名字。 */
async function fromNameDir(dir) {
  const names = await readdir(dir).catch(() => null)
  if (!names?.length) return null
  for (const name of names) {
    const path = join(dir, name)
    if (await isFile(path)) return { path, name }
  }
  return null
}

/**
 * 解析用户给的一个文件引用。
 * @param {string} ref   附件 id（`sha256:…`）、裸 64 位哈希、attachment:// 链接或本机路径
 * @param {{roots?: string[], dataRoots?: string[]}} options
 * @returns {Promise<{path: string, name: string, bytes: number}>}
 */
export async function resolveUserFile(ref, { roots, dataRoots = [] } = {}) {
  const raw = typeof ref === 'string' ? ref.trim() : ''
  if (!raw) throw Object.assign(new Error('没有给出文件。请把这个文件发到当前对话，或给出本机路径。'), { code: 'NO_FILE' })

  // 本机路径（`~` 展开）：存在就直接用。
  if (isAbsolute(raw) || raw.startsWith('~/')) {
    const path = raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw
    const info = await isFile(path)
    if (info) return { path, name: path.split('/').pop() || path, bytes: info.size }
    throw Object.assign(new Error(`找不到这个文件：${path}。可能已经挪走或删掉了。`), { code: 'NOT_FOUND' })
  }

  const match = HASH.exec(raw.replace(URL_LIKE, ''))
  const hash = match?.[1]?.toLowerCase()
  if (!hash) {
    throw Object.assign(new Error(`这不是一个附件 id：${raw}。把文件发到当前对话，或给出本机完整路径。`), { code: 'BAD_FILE' })
  }

  const a = hash.slice(0, 2)
  const dirs = (roots?.length ? roots : attachmentRoots(dataRoots)).map((root) => join(root))
  for (const root of dirs) {
    const named = await fromNameDir(join(root, 'files', a, hash))
    if (named) return { ...named, bytes: (await isFile(named.path)).size }
    for (const kind of ['file-objects', 'objects']) {
      const path = join(root, kind, a, hash)
      const info = await isFile(path)
      if (info) return { path, name: path.split('/').pop() || hash, bytes: info.size }
    }
  }

  throw Object.assign(new Error('这条附件已经不在本机了（可能被清理）。请把文件重新发到当前对话。'), { code: 'ATTACHMENT_GONE' })
}

/** 一组文件引用按顺序解析。 */
export async function resolveUserFiles(refs, options) {
  const out = []
  for (const ref of refs || []) out.push(await resolveUserFile(ref, options))
  return out
}
