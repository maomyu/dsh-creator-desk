/**
 * Thumbnails for the style pickers (风格库, 母画风), as files: the page shows them straight from
 * disk through DSH's file address, so no picture passes through the plugin's connection. A cover
 * that is small already is used as it is; a large one (an 8 MB PNG is common) is shrunk once to a
 * small JPEG with macOS `sips` and kept in the desk's cache folder.
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const EDGE = 360 // px, the longest side of a thumbnail (cards are ~130 px wide, 2x for retina)
const SMALL = 400 * 1024 // a picture up to this size is shown as it is

const mimeOf = (buf) => (buf[0] === 0x89 && buf[1] === 0x50 ? 'png' : buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : buf.slice(0, 4).toString() === 'RIFF' ? 'webp' : '')

function run(cmd, args) {
  return new Promise((resolve, reject) => execFile(cmd, args, { timeout: 15_000 }, (e) => (e ? reject(e) : resolve())))
}

export class Thumbs {
  constructor(dir) {
    this.dir = dir
    this.memory = new Map() // key → path
    this.pending = new Map()
  }

  /**
   * The path of a picture fit for a card: the file itself when small, else a cached small copy.
   * `source` is a file path, or a data URL another plugin gave (`id` names it then).
   */
  async path(source, id = '') {
    const src = String(source || '')
    if (!src) return ''
    let key, size = 0
    if (src.startsWith('data:')) key = 'd' + createHash('sha1').update(`${id}|${src.length}|${src.slice(-64)}`).digest('hex')
    else {
      const s = await stat(src).catch(() => null)
      if (!s?.isFile()) return ''
      size = s.size
      if (size <= SMALL) return src
      key = createHash('sha1').update(`${src}|${s.size}|${s.mtimeMs}`).digest('hex')
    }
    if (this.memory.has(key)) return this.memory.get(key)
    if (!this.pending.has(key)) {
      const p = this.make(key, src).catch(() => '').then((out) => { this.memory.set(key, out); this.pending.delete(key); return out })
      this.pending.set(key, p)
    }
    return this.pending.get(key)
  }

  async make(key, src) {
    const out = join(this.dir, key + '.jpg')
    if (await stat(out).then((s) => s.size > 0).catch(() => false)) return out
    await mkdir(this.dir, { recursive: true })
    let input = src
    if (src.startsWith('data:')) {
      const bytes = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64')
      const ext = mimeOf(bytes)
      if (!ext) return ''
      input = join(this.dir, `${key}.src.${ext}`)
      await writeFile(input, bytes)
      if (bytes.length <= SMALL) return input
    }
    try {
      await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '78', '-Z', String(EDGE), input, '--out', out])
      return out
    } catch {
      // No sips (not macOS): the original, as long as it is not huge.
      const s = await stat(input).catch(() => null)
      return s && s.size < 4 * 1024 * 1024 ? input : ''
    } finally {
      if (input !== src) await rm(input, { force: true }).catch(() => {})
    }
  }
}
