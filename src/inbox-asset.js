import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'

/** Serve the separately bundled inbox. Only its exact content URL is immutable. */
export function createInboxAsset(file = new URL('../dist/inbox.js', import.meta.url)) {
  let cached
  return async request => {
    try {
      const info = await stat(file, { bigint: true })
      const revision = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
      if (cached?.revision !== revision) {
        const asset = readFile(file).then(bytes => ({ bytes, digest: createHash('sha256').update(bytes).digest('hex') }))
        cached = { revision, asset }
        asset.catch(() => { if (cached?.asset === asset) cached = undefined })
      }
      const { bytes, digest } = await cached.asset
      const immutable = new URL(request.url).searchParams.get('v') === digest
      const etag = '"' + digest + '"'
      const headers = {
        'Content-Type': 'text/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ETag: etag,
        'Cache-Control': immutable ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      }
      const validators = request.headers.get('if-none-match')?.split(',') || []
      if (validators.some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === etag)) {
        return new Response(null, { status: 304, headers })
      }
      headers['Content-Length'] = String(bytes.length)
      return new Response(request.method === 'HEAD' ? null : bytes, { headers })
    } catch (error) {
      if (error.code === 'ENOENT') return new Response(null, { status: 404 })
      throw error
    }
  }
}
