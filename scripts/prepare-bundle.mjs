import { copyFile, lstat, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

// esbuild's installer hard-links its launcher to the platform executable.
// Some package installers unpack a tar hard-link as an empty regular file.
// Keep the bundled launcher as real bytes so installation needs no scripts.
const file = fileURLToPath(new URL('../node_modules/esbuild/bin/esbuild', import.meta.url))
const info = await lstat(file)
if (!info.isFile() || !info.size) throw new Error('Bundled esbuild launcher is missing or empty')
if (info.nlink > 1) {
  const temporary = `${file}.pack-${randomUUID()}`
  try {
    await copyFile(file, temporary)
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}
