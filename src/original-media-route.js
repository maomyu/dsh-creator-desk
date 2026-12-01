import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, sep } from 'node:path'
import { Readable } from 'node:stream'

// Content-addressed media filenames carry a SHA-256 hex digest and are never overwritten in place.
const IMMUTABLE_MEDIA = /^(?:cover|page|inline|asset|spare|video|take|present|narration)-[0-9a-f]{16,64}\.[a-z0-9]+$/i

const TYPES = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.webm': 'video/webm', '.ogv': 'video/ogg', '.mkv': 'video/x-matroska',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
}

function range(value, size) {
  if (!value) return { start: 0, end: size - 1, partial: false }
  const parsed = /^bytes=(\d*)-(\d*)$/i.exec(value)
  if (!parsed || (!parsed[1] && !parsed[2])) return null
  const start = parsed[1] ? Number(parsed[1]) : Math.max(0, size - Number(parsed[2]))
  const end = parsed[1] && parsed[2] ? Math.min(size - 1, Number(parsed[2])) : size - 1
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && start < size
    ? { start, end, partial: true } : null
}

function inside(root, path) {
  if (!root || !path) return false
  const rel = relative(root, path)
  return Boolean(rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}

/** Serve a single authorized file generation, including its validators and byte range. */
export async function originalMedia(request, directory) {
  const input = new URL(request.url).searchParams.get('path') || ''
  if (!isAbsolute(input) || input.includes('\0')) return new Response(null, { status: 400 })
  const [root, path] = await Promise.all([realpath(directory).catch(() => ''), realpath(input).catch(() => '')])
  if (!inside(root, path)) return new Response(null, { status: 404 })
  const mime = TYPES[extname(path).toLowerCase()]
  if (!mime) return new Response(null, { status: 404 })
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!file) return new Response(null, { status: 404 })
  let streaming = false
  try {
    const info = await file.stat({ bigint: true })
    const size = Number(info.size)
    if (!info.isFile() || !size || !Number.isSafeInteger(size)) return new Response(null, { status: 404 })
    // A rename during authorization must not bind a different generation to this response.
    const authorizedPath = await realpath(path).catch(() => '')
    const current = inside(root, authorizedPath) && await stat(authorizedPath, { bigint: true }).catch(() => null)
    if (!current || current.dev !== info.dev || current.ino !== info.ino) return new Response(null, { status: 404 })
    const etag = '"' + [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join('-') + '"'
    const cacheControl = IMMUTABLE_MEDIA.test(basename(path))
      ? 'private, max-age=31536000, immutable'
      : 'private, no-cache'
    const headers = {
      'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff', ETag: etag,
    }
    const validators = request.headers.get('if-none-match')?.split(',') || []
    if (validators.some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === etag)) {
      return new Response(null, { status: 304, headers })
    }
    const ifRange = request.headers.get('if-range')
    const selection = range(!ifRange || ifRange === etag ? request.headers.get('range') : null, size)
    if (!selection) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
    const { start, end, partial } = selection
    headers['Content-Length'] = String(end - start + 1)
    if (partial) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
    const init = { status: partial ? 206 : 200, headers }
    if (request.method === 'HEAD') return new Response(null, init)
    const stream = file.createReadStream({ start, end, signal: request.signal })
    const response = new Response(Readable.toWeb(stream), init)
    streaming = true
    return response
  } finally {
    // Once handed off, the stream closes the handle on end, cancellation or error.
    if (!streaming) await file.close()
  }
}
