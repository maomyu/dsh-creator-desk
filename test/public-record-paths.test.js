import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const vendor = fileURLToPath(new URL('../src/studios/video/vendor/wanggan/', import.meta.url))
function hasHome(value) {
  if (typeof value === 'string') return /(?:^|\s)(?:\/(?:Users|home)\/|[A-Z]:[\\/]Users[\\/])[^/\\\s]+[\\/]/i.test(value)
  return value !== null && typeof value === 'object' && Object.values(value).some(hasHome)
}

test('公开剪辑示例和验收记录不包含个人主目录路径', async () => {
  for (const entry of await readdir(vendor, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const file = join(entry.parentPath, entry.name)
    const data = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(hasHome(data), false, file.slice(vendor.length))
  }
})
