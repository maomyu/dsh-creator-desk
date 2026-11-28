import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeContent, renderArticle, renderFiles, sha256, PLATFORMS } from './content.js'
import { atomicJSON, loadMedia, privateDirectory, readJSON, resolveSource, safeChild, validId, writeNew } from './files.js'
import { need, PublisherError } from './errors.js'
import { capabilities, submitDraft, validateWechatDraft, validateWechatImages } from './publishing.js'

function packageFiles(content, media, source, revision) {
  const texts = renderFiles(content, media)
  const files = Object.entries(texts).map(([file, data]) => ({ file, sha256: sha256(data), bytes: Buffer.byteLength(data) }))
  const manifest = { format: 'dsh-content-package', version: 1, platform: content.platform, title: content.title, revision, source, media, files, publication: 'not_published' }
  texts['manifest.json'] = JSON.stringify(manifest, null, 2) + '\n'
  files.push({ file: 'manifest.json', sha256: sha256(texts['manifest.json']), bytes: Buffer.byteLength(texts['manifest.json']) })
  return { texts, files }
}

export class PublisherStore {
  constructor(directory, { hub = () => undefined, approve } = {}) {
    this.directory = directory; this.hub = hub; this.approve = approve; this.locks = new Map(); this.authorizations = new Set()
  }
  async init() { this.root ??= await privateDirectory(this.directory); return this.root }
  async lock(id, fn) {
    const prior = this.locks.get(id) ?? Promise.resolve()
    const task = prior.catch(() => {}).then(fn); this.locks.set(id, task)
    try { return await task } finally { if (this.locks.get(id) === task) this.locks.delete(id) }
  }
  async get(id) {
    need(validId(id), 'INVALID_PACKAGE', '发布包 ID 无效。'); await this.init()
    try {
      const row = await readJSON(this.root, `${id}.json`)
      need(row?.id === id && /^[a-f0-9]{64}$/.test(row.revision), 'PACKAGE_CHANGED', '发布包状态已改变，请重新准备。')
      return row
    } catch (e) { if (e.code === 'ENOENT') throw new PublisherError('PACKAGE_NOT_FOUND', '找不到这个发布包。'); throw e }
  }
  async archive(row) {
    const dir = await safeChild(this.root, [row.id], { directory: true })
    await atomicJSON(dir, `state-${row.revision}.json`, row)
  }
  async save(row) { await this.archive(row); await atomicJSON(this.root, `${row.id}.json`, row) }
  async historical(id, revision) {
    const dir = await safeChild(this.root, [id], { directory: true })
    try {
      const row = await readJSON(dir, `state-${revision}.json`)
      need(row?.id === id && row.revision === revision, 'PACKAGE_CHANGED', '旧版本状态已改变，不能重新提交。')
      return row
    } catch (e) { if (e.code === 'ENOENT') return null; throw e }
  }
  clearAuthorizations(id) { for (const key of this.authorizations) if (key.startsWith(`${id}:`)) this.authorizations.delete(key) }
  view(row) {
    return { id: row.id, platform: row.content.platform, title: row.content.title, revision: row.revision, status: row.status,
      directory: join(this.root, row.id, row.revision), files: row.files.map(x => x.file), mediaCount: row.media.length,
      confirmation: row.confirmation ? { accountId: row.confirmation.accountId, revision: row.confirmation.revision } : null,
      receipt: row.receipt ?? null, error: row.error ?? null,
      next: row.status === 'draft' ? '已保存到公众号草稿箱，尚未公开发布。' : row.status === 'uncertain' ? '请在公众号后台核实是否已创建草稿；不会自动重试。' : row.content.platform === 'wechat' ? '打开 article.html 核对正文；可手动粘贴或确认后保存公众号草稿。' : `发布包已备好，请自行进入${PLATFORMS[row.content.platform]}官方发布页上传。` }
  }
  async prepare(input, access) {
    const id = input.packageId || randomUUID(); need(validId(id), 'INVALID_PACKAGE', '发布包 ID 无效。')
    return this.lock(id, async () => {
      await this.init(); access.signal?.throwIfAborted()
      const previous = input.packageId ? await this.get(id) : null
      need(previous?.status !== 'submitting', 'PACKAGE_BUSY', '正在提交草稿，请等待本次结果。')
      let bodyMarkdown = input.bodyMarkdown, source = null
      if (input.sourcePath) {
        const { target, info } = await resolveSource(input.sourcePath, access)
        need(info.size === undefined || info.size <= 500000, 'SOURCE_TOO_LARGE', '原稿超过 500 KB，请先拆分。')
        const original = await access.fs.readText(target, access.signal)
        need(original.length <= 150000, 'SOURCE_TOO_LARGE', '原稿过长，请先拆分。')
        source = { path: target.displayPath, sha256: sha256(original) }
        bodyMarkdown ??= original
      }
      const content = normalizeContent({ ...input, bodyMarkdown })
      const loaded = await loadMedia(input.media, access)
      const media = loaded.map(({ data, ...row }) => row)
      // The same words can render differently after a theme/renderer update. Keep
      // exported revisions immutable by including the actual rendered output.
      const renderHash = sha256(JSON.stringify(renderFiles(content, media)))
      const revision = sha256(JSON.stringify({ content, media, source, renderHash }))
      if (previous?.revision === revision) { await this.verify(previous); return this.view(previous) }
      if (previous) await this.archive(previous)
      this.clearAuthorizations(id)
      const historical = await this.historical(id, revision)
      if (historical) {
        await this.verify(historical)
        if (historical.status === 'submitting') { historical.status = 'uncertain'; historical.error = { code: 'INTERRUPTED_SUBMISSION', message: '旧版本的提交曾被中断，请先检查公众号草稿箱。' } }
        await this.save(historical)
        return { ...this.view(historical), sourceUnchanged: true, previousConfirmationInvalidated: Boolean(previous?.confirmation) }
      }
      const dir = await safeChild(this.root, [id, revision], { directory: true })
      // A revision is immutable. A previously exported revision is verified before reuse.
      const { texts, files } = packageFiles(content, media, source, revision)
      for (const [file, data] of [...Object.entries(texts), ...loaded.map(x => [x.file, x.data])]) {
        access.signal?.throwIfAborted()
        const parts = [id, revision, ...file.split('/')]
        try { await writeNew(this.root, parts, data) }
        catch (e) { if (e.code !== 'EEXIST') throw e; need(sha256(await readFile(await safeChild(this.root, parts))) === sha256(data), 'PACKAGE_CHANGED', '同一版本的包内文件已被修改。请以新内容准备新版本。') }
      }
      const row = { id, revision, content, source, media, renderHash, files, status: 'prepared', confirmation: null, createdAt: previous?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString() }
      await this.save(row)
      return { ...this.view(row), sourceUnchanged: true, previousConfirmationInvalidated: Boolean(previous?.confirmation) }
    })
  }
  async verify(row) {
    try {
      need(sha256(JSON.stringify({ content: row.content, media: row.media, source: row.source, ...(row.renderHash ? { renderHash: row.renderHash } : {}) })) === row.revision, 'PACKAGE_CHANGED', '版本内容已变化。')
      if (row.renderHash) need(sha256(JSON.stringify(renderFiles(row.content, row.media))) === row.renderHash, 'PACKAGE_CHANGED', '排版已更新，请重新导出发布包。')
      const { files } = packageFiles(row.content, row.media, row.source, row.revision)
      need(JSON.stringify(files) === JSON.stringify(row.files), 'PACKAGE_CHANGED', '版本校验清单已变化。')
      for (const file of [...files, ...row.media]) {
        const data = await readFile(await safeChild(this.root, [row.id, row.revision, ...file.file.split('/')]))
        need(sha256(data) === file.sha256 && data.length === file.bytes, 'PACKAGE_CHANGED', '包内文件已修改。')
      }
    } catch (e) {
      this.clearAuthorizations(row.id)
      row.confirmation = null; row.status = 'changed'; row.error = { code: 'PACKAGE_CHANGED', message: '包内文件或版本状态已修改，旧确认已失效。请重新准备发布包。' }; await this.save(row)
      if (e.code === 'UNSAFE_PATH') throw e
      throw new PublisherError(row.error.code, row.error.message)
    }
  }
  async status(id) {
    await this.init()
    if (id) {
      const row = await this.get(id)
      if (row.status === 'submitting' && !this.locks.has(id)) { row.status = 'uncertain'; row.error = { code: 'INTERRUPTED_SUBMISSION', message: '上次提交被中断，请先检查公众号草稿箱。' }; await this.save(row) }
      await this.verify(row); return this.view(row)
    }
    const rows = []
    for (const file of (await readdir(this.root)).filter(x => /^[a-zA-Z0-9_-]+\.json$/.test(x) && !x.startsWith('tmp-'))) {
      const row = await readJSON(this.root, file); rows.push(this.view(row))
    }
    return rows.slice(-50).reverse()
  }
  async draft(id, revision, accountId, access) {
    return this.lock(id, async () => {
      const row = await this.get(id)
      need(row.revision === revision, 'STALE_REVISION', '发布内容已更新，请重新查看最新版本后再提交。')
      need(row.content.platform === 'wechat', 'MANUAL_PLATFORM', '抖音和小红书只制作发布包，请自行上传。')
      await this.verify(row)
      need(!['submitting', 'uncertain'].includes(row.status), 'SUBMISSION_UNCERTAIN', '上次提交可能已成功，请先检查公众号草稿箱，避免重复提交。')
      const hub = this.hub(), cap = await capabilities(hub, access.signal)
      need(cap?.supported && cap?.configured && cap?.draft && cap.accounts?.some(x => x.id === accountId), 'WECHAT_NOT_READY', '公众号草稿服务或账号尚未配置。请在「接口与密钥」配置公众号；当前发布包可以手动使用。')
      const account = cap.accounts.find(x => x.id === accountId)
      need(typeof account.identity === 'string' && /^[a-f0-9]{64}$/.test(account.identity), 'ACCOUNT_BINDING_UNAVAILABLE', '请将接口与密钥更新到 0.7.2 及以上，再确认公众号账号并提交草稿。发布包仍可手动使用。')
      const accountIdentity = account.identity
      if (row.status === 'draft') { need(row.receipt.accountId === accountId && row.receipt.accountIdentity === accountIdentity, 'ACCOUNT_CHANGED', '这个版本已保存到原公众号账号。请新建发布包。'); return this.view(row) }
      if (row.confirmation && (row.confirmation.accountId !== accountId || row.confirmation.accountIdentity !== accountIdentity)) {
        this.clearAuthorizations(id); row.confirmation = null; await this.save(row)
      }
      const cover = row.media.find(x => x.role === 'cover')
      need(cover && ['image/png', 'image/jpeg'].includes(cover.mimeType), 'COVER_REQUIRED', '公众号草稿需要一张 PNG 或 JPEG 封面。')
      need(row.media.every(x => x.role !== 'body' || x.mimeType.startsWith('image/')), 'UNSUPPORTED_ARTICLE_MEDIA', '公众号草稿正文只支持图片；其他媒体保留在本地发布包。')
      const html = renderArticle(row.content.bodyMarkdown, row.media, true, row.content.theme)
      validateWechatDraft(row.content, html)
      validateWechatImages(cover, row.media, html)
      const authorizationKey = `${id}:${revision}:${accountId}:${accountIdentity}`
      if (!this.authorizations.has(authorizationKey)) {
        need(typeof this.approve === 'function', 'CONFIRMATION_UNAVAILABLE', '当前对话无法显示确认卡片；没有提交草稿。')
        const allowed = await this.approve({ id, revision, accountId, accountIdentity, accountLabel: account.label || accountId, title: row.content.title, digest: row.content.digest, directory: join(this.root, id, revision), mediaCount: row.media.length }, access)
        need(allowed === true, 'NOT_CONFIRMED', '尚未确认保存到公众号草稿箱；没有提交。')
        await this.verify(row); access.signal?.throwIfAborted()
        const afterConfirmation = await capabilities(hub, access.signal)
        need(afterConfirmation.accounts?.some(x => x.id === accountId && x.identity === accountIdentity), 'ACCOUNT_CHANGED', '确认期间公众号账号已变化，没有上传。请重新核对账号并确认。')
        this.authorizations.add(authorizationKey)
        row.confirmation = { revision, accountId, accountIdentity, accountLabel: account.label || accountId, at: new Date().toISOString() }; await this.save(row)
      }
      const readAsset = async x => {
        const data = await readFile(await safeChild(this.root, [id, revision, ...x.file.split('/')]))
        need(sha256(data) === x.sha256 && data.length === x.bytes, 'PACKAGE_CHANGED', '提交的素材与确认版本不一致。')
        return { id: x.id, mimeType: x.mimeType, data: new Uint8Array(data) }
      }
      const payload = { title: row.content.title, author: row.content.author, digest: row.content.digest, html, cover: await readAsset(cover), media: await Promise.all(row.media.filter(x => html.includes(`src="media:${x.id}"`)).map(readAsset)) }
      access.signal?.throwIfAborted(); await this.verify(row)
      row.status = 'submitting'; row.error = null; await this.save(row)
      try {
        row.receipt = await submitDraft(hub, { accountId, accountIdentity, idempotencyKey: sha256(`${id}:${revision}:${accountId}`), content: payload }, access.signal)
        row.receipt.accountIdentity = accountIdentity
        row.status = 'draft'; row.updatedAt = new Date().toISOString(); await this.save(row)
      } catch (e) {
        row.status = e.uncertain === false ? 'failed' : 'uncertain'; row.error = { code: e.code, message: e.message }; await this.save(row)
      }
      return this.view(row)
    })
  }
}
