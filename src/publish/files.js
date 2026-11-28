import { lstat, mkdir, open, readFile, realpath, rename } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { need } from './errors.js'
import { sha256 } from './content.js'

export const inside = (root, path) => { const r = relative(root, path); return r === '' || (!r.startsWith(`..${sep}`) && r !== '..' && !isAbsolute(r)) }
export const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(value)
export async function privateDirectory(path) {
  need(isAbsolute(path), 'INVALID_DIRECTORY', '发布包目录必须是绝对路径。')
  try { const s = await lstat(path); need(s.isDirectory() && !s.isSymbolicLink(), 'UNSAFE_PATH', '发布包目录不能是符号链接。') }
  catch (e) { if (e.code !== 'ENOENT') throw e; await mkdir(path, { recursive: true, mode: 0o700 }) }
  return realpath(path)
}
export async function safeChild(root, parts, { directory = false } = {}) {
  need(parts.every(x => validId(x) || /^[a-f0-9]{64}$/.test(x) || /^[a-zA-Z0-9_-]+\.(?:json|md|html|txt|png|jpg|webp|gif|mp4|mov|mp3|wav)$/.test(x) || ['发布信息.md', '使用说明.txt'].includes(x)), 'UNSAFE_PATH', '包内文件名无效。')
  need(await realpath(root) === root, 'UNSAFE_PATH', '发布包目录已发生变化。')
  let path = root
  for (let i = 0; i < parts.length; i++) {
    path = join(path, parts[i]); const isDir = i < parts.length - 1 || directory
    let st
    try { st = await lstat(path) } catch (e) { if (e.code !== 'ENOENT') throw e }
    need(!st?.isSymbolicLink() && (!st || (isDir ? st.isDirectory() : st.isFile())), 'UNSAFE_PATH', '发布包路径含符号链接或不合适的文件类型。')
    if (!st && isDir) await mkdir(path, { mode: 0o700 })
  }
  return path
}
export async function writeNew(root, parts, data) {
  const path = await safeChild(root, parts)
  const file = await open(path, 'wx', 0o600)
  try { await file.writeFile(data) } finally { await file.close() }
  return path
}
export async function atomicJSON(root, name, data) {
  const target = await safeChild(root, [name])
  const tmp = await writeNew(root, [`tmp-${randomUUID()}.json`], JSON.stringify(data, null, 2) + '\n')
  await safeChild(root, [name]); await rename(tmp, target)
}
export async function readJSON(root, name) { return JSON.parse(await readFile(await safeChild(root, [name]), 'utf8')) }

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }
function sniff(bytes, mimeType) {
  if (mimeType === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
  if (mimeType === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
  if (mimeType === 'image/webp') return bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
  if (mimeType === 'image/gif') return /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString())
  if (mimeType === 'audio/wav') return bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WAVE'
  if (mimeType === 'audio/mpeg') return bytes.subarray(0, 3).toString() === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224)
  return bytes.subarray(4, 8).toString() === 'ftyp'
}
export async function resolveSource(path, access) {
  need(typeof path === 'string' && path.trim() && !path.includes('\0'), 'INVALID_PATH', '请提供有效的素材文件路径。')
  need(access.fs?.resolve && access.fs?.contains && access.fs?.stat, 'FILESYSTEM_UNAVAILABLE', '当前宿主没有文件读取服务。')
  const target = await access.fs.resolve(path, { cwd: access.cwd, signal: access.signal })
  const roots = [access.cwd, ...(access.roots ?? [])].filter(Boolean)
  let permitted = false
  for (const root of roots) {
    const base = await access.fs.resolve(root, { cwd: access.cwd, signal: access.signal })
    if (access.fs.contains(base, target)) { permitted = true; break }
  }
  need(permitted, 'SOURCE_OUTSIDE_WORKSPACE', '素材不在当前工作区或已登记工作区中。请先将它导出到工作区，再准备发布包。')
  const info = await access.fs.stat(target, access.signal)
  need(info?.type === 'file', 'SOURCE_NOT_FILE', '素材路径必须指向存在的普通文件。')
  return { target, info }
}
export async function loadMedia(inputs = [], access) {
  need(Array.isArray(inputs) && inputs.length <= 30, 'INVALID_MEDIA', '最多提供 30 个素材。')
  let total = 0; const seen = new Set(), rows = []
  for (const item of inputs) {
    access.signal?.throwIfAborted()
    need(validId(item?.id) && !seen.has(item.id), 'INVALID_MEDIA', '素材 ID 必须唯一，只含英文字母、数字、下划线和短横线。')
    seen.add(item.id)
    need(TYPES[item.mimeType] && ['cover', 'body', 'attachment'].includes(item.role || 'attachment'), 'INVALID_MEDIA', '素材类型或用途不受支持。')
    const { target, info } = await resolveSource(item.path, access)
    const max = item.mimeType.startsWith('image/') ? 20 * 1024 * 1024 : 200 * 1024 * 1024
    need(info.size === undefined || info.size <= max, 'MEDIA_TOO_LARGE', '图片最多 20 MB，音视频最多 200 MB。')
    const data = Buffer.from(await access.fs.readBytes(target, access.signal, max))
    need(sniff(data, item.mimeType), 'MEDIA_TYPE_MISMATCH', '素材内容与指定文件类型不一致。')
    total += data.length; need(total <= 400 * 1024 * 1024, 'MEDIA_TOO_LARGE', '单个发布包素材总量不能超过 400 MB。')
    rows.push({ id: item.id, role: item.role || 'attachment', mimeType: item.mimeType, file: `media/${item.id}.${TYPES[item.mimeType]}`, bytes: data.length, sha256: sha256(data), source: target.displayPath, data })
  }
  need(rows.filter(x => x.role === 'cover').length <= 1, 'INVALID_MEDIA', '封面只能指定一个。')
  return rows
}
