import { createHash } from 'node:crypto'
import { readFile, realpath, stat, writeFile, rename, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'

const BUILD_ID = /^bld_(\d{4})(\d{2})(\d{2})T[\w-]+$/u
const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

function inside(root, file) {
  const rel = relative(root, file)
  return rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

export function validBuildId(id) {
  return typeof id === 'string' && id.length < 96 && BUILD_ID.test(id)
}

/** Read one exact Result; recent-results pagination cannot hide this Build. */
export async function remakeManifest(root, buildId) {
  if (!validBuildId(buildId)) throw new Error('构建编号无效。')
  const [ , year, month, day] = buildId.match(BUILD_ID)
  const results = resolve(root, '.hypit/results')
  const dir = resolve(results, year + '-' + month + '-' + day, buildId)
  const file = await realpath(resolve(dir, 'result.json')).catch(() => '')
  if (!file) return null
  if (file !== resolve(dir, 'result.json')) throw new Error('构建清单路径不属于当前项目。')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  if (manifest?.format !== 'hypit.build-result@1') return null
  return { buildId, dir, manifest }
}

/** Follow Hypit's forwarded Output addresses, within this project's repository. */
async function fileOutput(root, result, name, visited = new Set()) {
  const key = `${result.buildId}:${name}`
  if (visited.has(key) || visited.size >= 30) return null
  visited.add(key)
  if (!Object.hasOwn(result.manifest.outputs ?? {}, name)) return null
  const value = result.manifest.outputs[name]?.value
  if (value?.kind === 'build-output') {
    const owner = await remakeManifest(root, value.build)
    return owner ? fileOutput(root, owner, value.output, visited) : null
  }
  if (value?.kind !== 'build-file' || !VIDEO_TYPES.has(value.mediaType)) return null
  if (typeof value.path !== 'string' || value.path.split('/').some(part => !part || part === '.' || part === '..')) return null
  const owner = value.build ? await remakeManifest(root, value.build) : result
  if (!owner) return null
  const candidate = resolve(owner.dir, value.path)
  if (!inside(owner.dir, candidate)) return null
  const file = await realpath(candidate).catch(() => '')
  if (file !== candidate) return null
  const info = await stat(file).catch(() => null)
  if (!info?.isFile() || info.size === 0) return null
  return { file, bytes: info.size, mime: value.mediaType }
}

export async function remakeVideo(root, result, output) {
  // Only a requested final target of a successful Build is selectable.
  if (result?.manifest.outcome !== 'complete' || typeof output !== 'string'
    || !Array.isArray(result.manifest.targets) || !result.manifest.targets.includes(output)) return null
  const media = await fileOutput(root, result, output)
  if (!media) return null
  return {
    ...media, buildId: result.buildId, output,
    label: result.manifest.outputs[output].displayName || output,
    createdAt: Number.isFinite(result.manifest.finishedAt) ? new Date(result.manifest.finishedAt).toISOString() : null,
  }
}

export async function remakeVideos(root, result) {
  if (result?.manifest.outcome !== 'complete' || !Array.isArray(result.manifest.targets)) return []
  const films = await Promise.all(result.manifest.targets.map(output => remakeVideo(root, result, output)))
  return films.filter(Boolean).map(({ file, ...film }) => film)
}

function xmlValue(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function outputOfTag(tag) {
  const output = tag.match(/\boutput\s*=\s*(?:"([^"]*)"|'([^']*)')/u)
  return output?.[1] ?? output?.[2]
}

/** Replace only the explicit Candidate selections requested by the directing caller. */
export function reuseRunSource(source, result, outputs) {
  if (!Array.isArray(outputs) || !outputs.length) return source
  const selected = new Set(outputs)
  for (const output of selected) {
    if (typeof output !== 'string' || !/^[\w.-]+$/u.test(output) || !Object.hasOwn(result.manifest.outputs ?? {}, output)) {
      throw new Error(`先前构建没有可复用的输出 ${String(output ?? '').slice(0, 100)}。`)
    }
  }
  // Preserve comments and unrelated satisfy declarations. Run selections are self-closing tags.
  const remaining = source.replace(/<!--[\s\S]*?-->|<satisfy\b(?:[^"'>]|"[^"]*"|'[^']*')*?\/\s*>/gu, tag => {
    return tag.startsWith('<!--') || !selected.has(outputOfTag(tag)) ? tag : ''
  })
  const closing = [...remaining.matchAll(/<!--[\s\S]*?-->|<\/svrun\s*>/gu)].findLast(tag => tag[0].startsWith('</svrun'))?.index
  if (closing === undefined) throw new Error('执行清单缺少结束标签。')
  const declarations = []
  for (const output of selected) {
    const id = 'dsh-reuse-' + createHash('sha256').update(result.buildId + '\0' + output).digest('hex').slice(0, 16)
    if (!remaining.includes(`id="${id}"`)) {
      declarations.push(`  <build-record id="${id}" build="${result.buildId}" output="${xmlValue(output)}"/>`)
    }
    declarations.push(`  <satisfy output="${xmlValue(output)}" candidate="${id}"/>`)
  }
  return remaining.slice(0, closing).trimEnd() + '\n' + declarations.join('\n') + '\n' + remaining.slice(closing)
}

export async function writeReusedRun(run, targetRun, result, outputs) {
  if (dirname(run) !== dirname(targetRun)) throw new Error('复用执行清单需与原执行清单在同一目录。')
  const contents = await readFile(run, 'utf8')
  const revised = reuseRunSource(contents, result, outputs)
  if (run === targetRun && contents === revised) return
  const temp = resolve(dirname(targetRun), '.' + basename(targetRun) + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp')
  await writeFile(temp, revised, { flag: 'wx', mode: 0o600 })
  try { await rename(temp, targetRun) }
  finally { await rm(temp, { force: true }) }
}
