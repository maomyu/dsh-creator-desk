/**
 * The file access the publish step expects, for files the desk owns.
 * Only paths inside the desk's media folder resolve; nothing else can be read.
 */
import { execFile } from 'node:child_process'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const inside = (root, p) => { const r = relative(root, p); return r === '' || (!r.startsWith('..' + sep) && r !== '..' && !isAbsolute(r)) }

export function localAccess(dir, signal) {
  // Compare real paths on both sides (macOS /var is /private/var).
  let real = dir
  const rootReady = realpath(dir).then((r) => { real = r }).catch(() => {})
  const root = { toString: () => real }
  const fs = {
    async resolve(p) {
      await rootReady
      const full = await realpath(resolve(String(root), String(p))).catch(() => resolve(String(root), String(p)))
      return Object.assign(new String(full), { toString: () => full, displayPath: full, path: full })
    },
    contains(base, target) { return inside(String(base), String(target)) },
    async stat(target) { const s = await stat(String(target)); return { type: s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other', size: s.size } },
    async readBytes(target, _signal, max) {
      await rootReady
      const target2 = await realpath(String(target)).catch(() => String(target))
      if (!inside(String(root), target2)) throw Object.assign(new Error('不在工作台素材目录里。'), { code: 'FS_DENIED' })
      const data = await readFile(target2)
      if (max && data.length > max) throw Object.assign(new Error('文件太大。'), { code: 'FS_TOO_LARGE' })
      return data
    },
    async readText(target) { return (await fs.readBytes(target)).toString('utf8') },
  }
  return { fs, cwd: dir, roots: [dir], signal }
}

/** Open a folder the desk created, in Finder (macOS) or the system file manager. */
export async function reveal(path, root) {
  const real = await realpath(path).catch(() => '')
  if (!real || !inside(await realpath(root), real)) throw Object.assign(new Error('只能打开工作台自己的文件夹。'), { code: 'UNSAFE_PATH' })
  const [cmd, args] = process.platform === 'darwin' ? ['open', [real]] : process.platform === 'win32' ? ['explorer.exe', [real]] : ['xdg-open', [real]]
  await new Promise((done) => execFile(cmd, args, { timeout: 10_000 }, () => done()))
  return { ok: true }
}
