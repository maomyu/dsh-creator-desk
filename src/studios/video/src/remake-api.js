import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { link, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { isHypitProject, runHypit, validateCommandSource } from './store.js'
import { remakeManifest, remakeVideo, remakeVideos, validBuildId, writeReusedRun } from './remake-results.js'

const QUOTE_TTL_MS = 15 * 60 * 1000
const JSON_LIMIT = 8 * 1024 * 1024
const QUOTE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u
const SKIP_DIRS = new Set(['.git', '.hypit', 'node_modules'])

function isWithin(root, path) {
  const rel = relative(root, path)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

function statusError(message, code) {
  return Object.assign(new Error(message), { code })
}

/** Accept only the CLI's versioned machine records. Error and truncation are never approval. */
function machine(output, format) {
  try {
    const value = JSON.parse(output.stdout)
    return value?.format === `hypit.cli-${format}@1` ? value : null
  } catch { return null }
}

function diagnostics(result, value) {
  const lines = [...(value?.diagnostics ?? []), ...(value?.producerFailures ?? []), ...(value?.preflight?.diagnostics ?? [])]
    .map(item => item?.message).filter(Boolean)
  const stderr = String(result.stderr ?? '').split(/\r?\n/u).filter(line => !/^\(node:\d+\)|^\(Use `node/u.test(line)).join('\n')
  return (lines.join('\n') || stderr.trim() || String(result.stdout ?? '').trim()).slice(0, 2500)
}

function amountText(value) {
  if (typeof value === 'string') return value.trim().slice(0, 2000)
  if (value && typeof value === 'object' && Object.keys(value).length) return JSON.stringify(value).slice(0, 2000)
  return ''
}

function pricingLink(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : ''
  } catch { return '' }
}

function quoteGroups(pricing) {
  return (pricing?.groups ?? []).map(group => ({
    capability: group.capability,
    endpoint: group.endpoint ?? '',
    count: group.requests?.length ?? 0,
    rate: (group.pricingDocuments ?? []).map(doc => amountText(doc.summary) || amountText(doc.data)).filter(Boolean).join('\n').slice(0, 4000),
    pricingUrl: pricingLink(group.pricing?.url || group.pricingDocuments?.[0]?.source),
    error: group.pricingError || (group.status === 'resolved' ? '' : '没有可用的服务绑定'),
  }))
}

function fallbackGroups(plan) {
  const groups = new Map()
  for (const need of plan?.needs ?? []) {
    const provider = plan.providers?.find(provider => provider.request === need.request)
    const key = JSON.stringify([need.capability, provider?.endpoint])
    const group = groups.get(key) ?? {
      capability: need.capability, endpoint: provider?.endpoint ?? '', count: 0, rate: '',
      pricingUrl: pricingLink(provider?.pricing?.url), error: provider?.status === 'resolved' ? '' : '没有可用的服务绑定',
    }
    group.count++
    groups.set(key, group)
  }
  return [...groups.values()]
}

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

async function saveJson(file, value, exclusive = false) {
  const temp = file + '.' + randomUUID() + '.tmp'
  await writeFile(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
  try {
    if (exclusive) await link(temp, file)
    else await rename(temp, file)
  } finally { await rm(temp, { force: true }) }
}

/** The minute-level price receipt is bound to actual project files, the selected Profile and the plan. */
async function fingerprint(root, profile, plan) {
  const hash = createHash('sha256')
  async function addFile(file, label) {
    const info = await stat(file)
    if (!info.isFile()) throw new Error('报价的输入需要是项目内的文件。')
    hash.update(JSON.stringify([label, info.size]) + '\n')
    for await (const block of createReadStream(file)) hash.update(block)
  }
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name) || entry.name === 'FEEDBACK.json' || entry.name.startsWith('.dsh-review-') || entry.name === '.DS_Store') continue
      const file = resolve(dir, entry.name)
      if (entry.isDirectory()) await walk(file)
      else if (entry.isFile()) await addFile(file, relative(root, file))
      else if (entry.isSymbolicLink()) throw new Error('报价时无法核对项目中的符号链接。请将制作输入放入项目目录。')
    }
  }
  await walk(root)
  if (profile) await addFile(profile, profile)
  hash.update(JSON.stringify(plan))
  return hash.digest('hex')
}

function normalizeBuild(build, fallbackId = '') {
  const id = build?.id || fallbackId
  const outcome = build?.work?.outcome || build?.result?.state
  let status = 'unknown'
  if (['complete', 'failed', 'cancelled'].includes(outcome)) status = outcome
  else if (build?.work?.state === 'submitting') status = 'queued'
  else if (build?.work?.state === 'working' || outcome === 'open') status = 'running'
  const requests = build?.work?.requests
  const summary = build?.attention?.message || build?.failure || (requests ? `已完成 ${requests.completed} / ${requests.total} 个请求` : '')
  return { id, status, summary, ...(requests ? { progress: requests } : {}) }
}

/** Wait for the native command's loopback link, and retain only that process. */
function launchStudio(executable, args, cwd) {
  const child = spawn(executable, args, {
    cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  })
  const ready = new Promise((resolve, reject) => {
    let output = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('Studio 启动超时。')) }, 45_000)
    const fail = error => { clearTimeout(timer); reject(error) }
    const read = chunk => {
      output = (output + String(chunk)).slice(-12000)
      const match = output.match(/http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{2,5}(?=\/|\s)/u)
      if (!match) return
      clearTimeout(timer)
      resolve(new URL('/#comments', match[0]).href)
    }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)
    child.once('error', fail)
    child.once('close', () => fail(new Error(output.trim().slice(-2000) || 'Studio 没有输出审片地址。')))
  })
  return { child, ready }
}

export function createRemakeApi({ admit, findExecutor, execute = runHypit, openStudio = launchStudio, onDispose = () => {} }) {
  const studios = new Map()
  const executors = new Map()
  onDispose(() => {
    for (const studio of studios.values()) studio.child.kill()
    studios.clear()
  })

  async function projectRoot(project) {
    const admitted = await admit(project)
    const root = admitted && await realpath(admitted).catch(() => '')
    if (!root || !(await isHypitProject(root))) throw statusError('找不到这篇稿件绑定的 Hypit 项目。', 'unknown-project')
    return root
  }

  async function runFile(root, run, mayCreate = false) {
    const rel = validateCommandSource(run, 'plan')
    if (rel.includes('\\')) throw statusError('执行清单路径无效。', 'invalid-run')
    const expected = resolve(root, rel)
    const canonical = await realpath(expected).catch(() => '')
    if (!isWithin(root, expected) || (canonical && canonical !== expected)) throw statusError('执行清单必须位于当前项目内。', 'invalid-run')
    if (!canonical) {
      if (mayCreate && await realpath(dirname(expected)) === dirname(expected)) return { path: expected, rel: relative(root, expected) }
      throw statusError('找不到这份执行清单。', 'missing-run')
    }
    if (!(await stat(canonical)).isFile()) throw statusError('执行清单需要是文件。', 'invalid-run')
    return { path: canonical, rel: relative(root, canonical) }
  }

  async function executor(root) {
    const current = executors.get(root)
    if (current && Date.now() - current.at < 60_000) return current.path
    const value = await findExecutor([root])
    // The selected executable may be slow to return --version while a Build uses the machine.
    if (!value?.found || !value.path) throw statusError('Hypit 执行器暂时不可用。', 'missing-executor')
    if (executors.size > 50) executors.clear()
    executors.set(root, { path: value.path, at: Date.now() })
    return value.path
  }

  function command(bin, root, args, timeout = 30_000) {
    return execute(bin, [...args, '--json'], { cwd: root, timeout, outputChars: JSON_LIMIT })
  }

  async function paths(bin, root) {
    const result = await command(bin, root, ['paths'])
    const selection = machine(result, 'paths')
    if (!result.ok || !selection) throw statusError('无法读取当前项目的 Runtime Profile。', 'unknown-runtime')
    return selection
  }

  const planRun = (bin, root, run, profile, timeout) => command(bin, root, ['plan', run, ...(profile ? ['--runtime', profile] : [])], timeout)

  async function receiptFolder(root) {
    const folder = resolve(root, '.hypit/dsh-remake')
    await mkdir(folder, { recursive: true, mode: 0o700 })
    if (await realpath(folder) !== folder) throw statusError('项目制作记录目录路径无效。', 'invalid-project-state')
    return folder
  }

  async function submitReceipt(root, bin, submitted) {
    if (submitted.build) return submitted.build
    const result = await command(bin, root, ['builds'], 8000)
    const match = machine(result, 'builds')?.builds?.find(build => build.title === submitted.title && validBuildId(build.id))
    if (match) return { id: match.id, status: match.outcome, summary: '' }
    const active = await command(bin, root, ['activity', ...(submitted.profile ? ['--runtime', submitted.profile] : [])], 8000)
    for (const build of machine(active, 'activity')?.builds ?? []) {
      if (!validBuildId(build.id)) continue
      const state = await remakeManifest(root, build.id)
      if (state?.manifest?.title === submitted.title) return normalizeBuild(build)
    }
    return { id: '', status: 'unknown', summary: '这次提交结果尚未确认。请在 Hypit 查看该任务的状态。' }
  }

  async function claimRun(root, folder, bin, run, quoteId, title, profile) {
    const key = createHash('sha256').update(run).digest('hex')
    let slot = resolve(folder, `run-${key}.json`)
    // Each definitive failed or cancelled attempt exposes one next slot.
    // Active/unknown attempts retain their slot across plugin reloads and different quote IDs.
    for (;;) {
      try {
        await saveJson(slot, { quoteId, title, profile }, true)
        return null
      } catch (error) { if (error.code !== 'EEXIST') throw error }
      const claim = await readJson(slot)
      if (!claim?.quoteId || !QUOTE_ID.test(claim.quoteId)) throw statusError('找不到这份执行清单的提交记录。', 'build-unconfirmed')
      const submittedFile = resolve(folder, `build-${claim.quoteId}.json`)
      const past = await submitReceipt(root, bin, await readJson(submittedFile) ?? claim)
      if (claim.quoteId === quoteId) return past
      const result = past.id ? await remakeManifest(root, past.id) : null
      const outcome = result?.manifest?.outcome || past.status
      if (outcome === 'complete') throw statusError('这份执行清单已经有成片。如需再做一版，请从成片发起修改。', 'run-already-built')
      if (outcome !== 'failed' && outcome !== 'cancelled') {
        throw statusError('这份执行清单已有构建在运行或等待确认，请查看原构建。', 'run-in-progress')
      }
      slot = resolve(folder, `run-${key}-after-${claim.quoteId}.json`)
    }
  }

  // A completed Run keeps its submission identity. Review edits get a new Run
  // beside the original, so relative Author/Recipe paths still resolve and an
  // old approval can never accidentally submit the revision.
  async function editableRun(root, selected) {
    const folder = await receiptFolder(root)
    const key = createHash('sha256').update(selected.rel).digest('hex')
    let slot = resolve(folder, `run-${key}.json`)
    const visited = new Set()
    for (;;) {
      const claim = await readJson(slot)
      if (!claim) return selected
      if (!QUOTE_ID.test(claim.quoteId || '') || visited.has(claim.quoteId)) {
        throw statusError('找不到这份执行清单的提交记录。', 'build-unconfirmed')
      }
      visited.add(claim.quoteId)
      const submitted = await readJson(resolve(folder, `build-${claim.quoteId}.json`))
      const build = submitted?.build
      const result = validBuildId(build?.id) ? await remakeManifest(root, build.id) : null
      const outcome = result?.manifest?.outcome || build?.status
      if (outcome === 'complete') {
        const revision = resolve(dirname(selected.path), `${basename(selected.path, '.svrun')}-revision-${randomUUID()}.svrun`)
        await writeFile(revision, await readFile(selected.path), { flag: 'wx' })
        return runFile(root, relative(root, revision))
      }
      // Unknown/active submissions retain their original identity. Only known
      // failed attempts have a subsequent slot that may have completed.
      if (outcome !== 'failed' && outcome !== 'cancelled') return selected
      slot = resolve(folder, `run-${key}-after-${claim.quoteId}.json`)
    }
  }

  return {
    async remakeCheck({ project, run } = {}) {
      const root = await projectRoot(project)
      const selected = await editableRun(root, await runFile(root, run))
      const bin = await executor(root)
      const checked = await command(bin, root, ['check', selected.path])
      const check = machine(checked, 'check')
      if (!checked.ok || check?.ok !== true) return { ok: false, run: selected.rel, output: diagnostics(checked, check) || '执行清单没有通过检查。' }
      const planned = await planRun(bin, root, selected.path)
      const plan = machine(planned, 'plan')
      // A valid author graph can precede a working Runtime. Providers are checked again at quote.
      const ok = plan?.ok === true || Boolean(plan && plan.producerFailureCount === 0 && plan.requestIssueCount === 0
        && (plan.preflight?.ok === false || plan.unresolvedRequestCount || plan.unsupportedRequestCount))
      return {
        ok,
        run: selected.rel,
        output: ok ? '执行清单和关联脚本已通过 Hypit 检查。' : diagnostics(planned, plan) || 'Hypit 执行计划没有通过检查。',
      }
    },

    async remakeQuote({ project, run } = {}) {
      const root = await projectRoot(project)
      const selected = await runFile(root, run)
      const bin = await executor(root)
      const selection = await paths(bin, root)
      const profile = typeof selection.profile === 'string' ? selection.profile : ''
      const planned = await planRun(bin, root, selected.path, profile)
      const plan = machine(planned, 'plan')
      const blocked = {
        quoteId: '', status: 'unavailable', canBuild: false, run: selected.rel,
        requestCount: plan?.requestCount ?? 0, freeCount: plan?.localRequestCount ?? 0,
        requests: fallbackGroups(plan), groups: fallbackGroups(plan),
      }
      if (!planned.ok || plan?.ok !== true) return { ...blocked, summary: diagnostics(planned, plan) || 'Hypit 执行计划没有通过检查。' }
      if (!profile) return { ...blocked, summary: '请选择这个项目的 Runtime Profile，再获取报价。' }
      if (plan.preflight?.ok !== true || plan.unresolvedRequestCount || plan.unsupportedRequestCount) {
        return { ...blocked, summary: (plan.preflight?.diagnostics ?? []).map(item => item.message).filter(Boolean).join('\n').slice(0, 2500) || '当前 Runtime Profile 还不能运行这份计划。' }
      }
      const before = await fingerprint(root, profile, plan)
      const priced = await command(bin, root, ['pricing', selected.path, '--runtime', profile], 38_000)
      const pricing = machine(priced, 'pricing')
      const groups = quoteGroups(pricing)
      const known = pricing && pricing.requestCount === plan.requestCount
        && pricing.noChargeRequestCount + groups.reduce((sum, group) => sum + (group.rate && !group.error && group.endpoint ? group.count : 0), 0) === pricing.requestCount
      if (!priced.ok || !known) {
        return { ...blocked, groups: groups.length ? groups : blocked.groups, summary: diagnostics(priced, pricing) || 'Hypit 没有返回全部请求的费率，暂时无法报价。' }
      }
      if (before !== await fingerprint(root, profile, plan)) throw statusError('获取报价期间制作文件发生变化，请重新报价。', 'stale-quote')
      const quoteId = randomUUID()
      const status = pricing.noChargeRequestCount === pricing.requestCount ? 'free' : 'priced'
      const folder = await receiptFolder(root)
      await saveJson(resolve(folder, `quote-${quoteId}.json`),
        { signature: before, profile, run: selected.rel, expiresAt: Date.now() + QUOTE_TTL_MS }, true)
      return {
        quoteId, status, canBuild: true, run: selected.rel, requestCount: pricing.requestCount,
        freeCount: pricing.noChargeRequestCount, requests: groups, groups,
        summary: status === 'free' ? 'Hypit 确认此计划没有服务商收费请求。'
          : `共 ${pricing.requestCount - pricing.noChargeRequestCount} 个服务商请求，费用按所列费率和实际用量计算。`,
      }
    },

    async remakeBuild({ project, run, quoteId, confirmed } = {}) {
      if (confirmed !== true) throw statusError('请先确认这份报价。', 'approval-required')
      if (typeof quoteId !== 'string' || !QUOTE_ID.test(quoteId)) throw statusError('请先取得有效报价。', 'invalid-quote')
      const root = await projectRoot(project)
      const selected = await runFile(root, run)
      const folder = await receiptFolder(root)
      const quote = await readJson(resolve(folder, `quote-${quoteId}.json`))
      if (!quote || quote.run !== selected.rel) throw statusError('报价与当前执行清单不一致。', 'invalid-quote')
      const submittedFile = resolve(folder, `build-${quoteId}.json`)
      const bin = await executor(root)
      const submitted = await readJson(submittedFile)
      if (submitted) return submitReceipt(root, bin, submitted)
      if (Date.now() > quote.expiresAt) throw statusError('这份报价已过期，请重新报价。', 'stale-quote')
      const selection = await paths(bin, root)
      if (selection.profile !== quote.profile) throw statusError('项目使用的 Runtime Profile 已变更，请重新报价。', 'stale-quote')
      const planned = await planRun(bin, root, selected.path, quote.profile)
      const plan = machine(planned, 'plan')
      if (!planned.ok || plan?.ok !== true || plan.preflight?.ok !== true || quote.signature !== await fingerprint(root, quote.profile, plan)) {
        throw statusError('报价所依据的制作文件或执行计划已变更，请重新报价。', 'stale-quote')
      }
      const title = `自媒体工作台 · ${basename(selected.rel, '.svrun')} · ${quoteId}`
      const current = await claimRun(root, folder, bin, selected.rel, quoteId, title, quote.profile)
      if (current) return current
      await saveJson(submittedFile, { title, profile: quote.profile }, true)
      // Submit a durable build without following it in this CLI invocation.
      // The Worker owns execution. Status checks recover this same receipt.
      const result = await command(bin, root, ['build', selected.path, '--runtime', quote.profile, '--title', title])
      const accepted = machine(result, 'build')?.build
      if (!validBuildId(accepted?.id)) {
        const detail = diagnostics(result)
        if (detail.includes('no Build was queued')) {
          const build = { id: '', status: 'failed', summary: detail }
          await saveJson(submittedFile, { title, profile: quote.profile, build })
          return build
        }
        const recovered = await submitReceipt(root, bin, { title, profile: quote.profile })
        return !recovered.id && detail ? { ...recovered, summary: detail } : recovered
      }
      const build = normalizeBuild(accepted)
      await saveJson(submittedFile, { title, profile: quote.profile, build })
      return build
    },

    async remakeBuildState({ project, buildId } = {}) {
      const root = await projectRoot(project)
      if (!validBuildId(buildId)) throw statusError('构建编号无效。', 'invalid-build')
      const manifest = await remakeManifest(root, buildId)
      if (['complete', 'failed', 'cancelled'].includes(manifest?.manifest.outcome)) {
        return {
          id: buildId, status: manifest.manifest.outcome, summary: String(manifest.manifest.failure || '').slice(0, 2500),
          results: await remakeVideos(root, manifest),
        }
      }
      const bin = await executor(root)
      const quoteId = typeof manifest?.manifest.title === 'string' ? manifest.manifest.title.split(' · ').at(-1) : ''
      const ticket = quoteId && QUOTE_ID.test(quoteId) ? await readJson(resolve(root, '.hypit/dsh-remake', `build-${quoteId}.json`)) : null
      const result = await command(bin, root, ['status', buildId, ...(ticket?.profile ? ['--runtime', ticket.profile] : [])], 30_000)
      const status = machine(result, 'status')?.build
      if (!result.ok || !status) {
        // A busy renderer can delay the CLI. This does not prove that the Build failed,
        // finished, or disappeared, and must never invite a duplicate submission.
        return { id: buildId, status: 'unknown', summary: result.timedOut
          ? '状态查询暂时超时，构建编号已保留。稍后重试查询即可，无需重新制作。'
          : '暂时无法确认构建进度，构建编号已保留。稍后重试查询即可，无需重新制作。', results: [] }
      }
      return { ...normalizeBuild(status, buildId), results: [] }
    },

    async remakeResult({ project, buildId, output } = {}) {
      const root = await projectRoot(project)
      const result = await remakeManifest(root, buildId)
      const video = await remakeVideo(root, result, output)
      if (!video) throw statusError('所选构建没有这份已完成的视频输出。', 'missing-result')
      return video
    },

    async remakeReuse({ project, run, buildId, outputs, targetRun = run } = {}) {
      const root = await projectRoot(project)
      const selected = await runFile(root, run)
      const target = await runFile(root, targetRun, true)
      const result = await remakeManifest(root, buildId)
      if (result?.manifest.outcome !== 'complete') throw statusError('要复用的构建还没有完整结果。', 'missing-result')
      if (result.manifest.run?.id && resolve(root, result.manifest.run.id) === target.path) {
        throw statusError('修订需要单独的执行清单，才能继续审看片源构建。', 'need-revision-run')
      }
      const reuse = Array.isArray(outputs) ? [...new Set(outputs)] : []
      await writeReusedRun(selected.path, target.path, result, reuse)
      return { run: target.rel, reused: reuse }
    },

    async remakeStudio({ project, run, buildId, outputs, output } = {}) {
      const root = await projectRoot(project)
      const selected = await runFile(root, run)
      const bin = await executor(root)
      const folder = await receiptFolder(root)
      const profile = resolve(folder, 'studio.runtime.json')
      let reviewRun = selected.path
      let reviewedFilm
      let buildResult
      if (buildId) {
        const result = await remakeManifest(root, buildId)
        if (result?.manifest.outcome !== 'complete' || !result.manifest.run?.id
          || resolve(root, result.manifest.run.id) !== selected.path) throw statusError('所选构建不属于这次制作的执行清单。', 'wrong-studio-build')
        const videos = await remakeVideos(root, result)
        reviewedFilm = output ? videos.find(video => video.output === output) : videos.length === 1 ? videos[0] : undefined
        if (output && !reviewedFilm) throw statusError('所选构建没有这份已完成的视频输出。', 'missing-result')
        const reviewPath = relative(root, resolve(dirname(selected.path), `.dsh-review-${buildId}.svrun`))
        const target = await runFile(root, reviewPath, true)
        reviewRun = target.path
        buildResult = result
      }
      let session = studios.get(reviewRun)
      if (!session || session.child.exitCode !== null || session.child.killed) {
        await writeFile(profile, JSON.stringify({
          format: 'hypit.runtime-local@1', dataRoot: './studio-runtime', credentials: {},
          endpoints: {
            'media.local': { use: '@hypit/media-local' },
            'html.local': { use: '@hypit/provider-html-local' },
          },
        }), { mode: 0o600 })
        if (buildResult) await writeReusedRun(selected.path, reviewRun, buildResult, outputs)
        const planned = await planRun(bin, root, reviewRun, profile, 50_000)
        const plan = machine(planned, 'plan')
        if (!planned.ok || plan?.ok !== true) {
          const message = planned.timedOut ? 'Studio 检查超时，请稍后再打开。' : diagnostics(planned, plan) || 'Studio 执行清单没有通过检查。'
          throw statusError(message, 'studio-plan-failed')
        }
        if (plan.localRequestCount !== plan.requestCount) {
          throw statusError('审片还缺可用素材。请引用这次构建的素材输出，再打开 Studio。', 'studio-media-required')
        }
        session = openStudio(bin, ['studio', '--run', reviewRun, '--runtime', profile, '--port', '5179'], root)
        studios.set(reviewRun, session)
        session.child.once('close', () => { if (studios.get(reviewRun) === session) studios.delete(reviewRun) })
      }
      const url = await session.ready
      const artifact = reviewedFilm && new URL('/__studio/artifact', url)
      if (artifact) artifact.search = new URLSearchParams({ build: buildId, output: reviewedFilm.output })
      return {
        url, run: selected.rel, reviewRun: relative(root, reviewRun), buildId: buildId ?? '',
        ...(artifact ? { artifactUrl: artifact.href, output: reviewedFilm.output } : {}),
      }
    },
  }
}
