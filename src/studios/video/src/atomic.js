import { randomUUID } from 'node:crypto'
import { mkdir, writeFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'

export async function atomic(file, value) {
  await mkdir(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(value, null, 2) + '\n')
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true })
  }
}
