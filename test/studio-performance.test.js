import assert from 'node:assert/strict'
import test from 'node:test'
import { watchStudioResult } from '../src/studios/result-watch.js'
import { assetPreviewUrl } from '../src/studios/image/src/store.js'
import { watchPreviewMedia } from '../src/tabletop/preview-media.js'

test('an existing clip opens before its shared local tool check completes', {timeout:5000}, async t => {
  let nativeRequest
  try { ({nativeRequest} = await import('../src/studios/video/src/native-video.js')) }
  catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('@deepseek-ai/dsh-tools')) return t.skip('requires the DSH host')
    throw error
  }
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'clip-diagnostics-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  await mkdir(join(dir,'assets'))
  await writeFile(join(dir,'assets/master.mp4'), 'stored media')
  const project = {id:'p', versions:[], transcript:[]}
  const probe = Promise.withResolvers()
  let checks = 0
  const host = {
    native:{base:dir, sessions:{sid:{id:'clip:p', kind:'clip'}}},
    clips:{store:{get:async () => project, root:() => dir}, images:{list:async () => ({assets:[]})},
      environment:() => { checks++; return probe.promise }},
  }
  const request = () => nativeRequest(host, {op:'native-result', id:'clip:p', sessionId:'sid'})
  const [first, duplicate] = await Promise.all([request(), request()])
  assert.equal(checks, 1)
  assert.equal(first.versions[0].id, 'original')
  assert.equal(first.environmentPending, true)
  assert.deepEqual(duplicate, first)
  probe.resolve({ffmpeg:{ok:true}, asr:{ok:false}})
  const settled = await request()
  assert.equal(checks, 1)
  assert.equal(settled.environmentPending, undefined)
  assert.match(settled.environment, /语音识别/u)
  assert.deepEqual(settled.versions, first.versions)
})

test('gallery previews use cacheable DSH file URLs and leave unrelated paths out', () => {
  const asset = { file: 'asset-1.png', preview: 'asset-1.preview.jpg' }
  const url = new URL(assetPreviewUrl(asset), 'http://localhost/')
  assert.equal(url.pathname, '/api/file')
  assert(url.searchParams.get('path').endsWith('/image-workbench/assets/asset-1.preview.jpg'))
  assert.equal(assetPreviewUrl({file: '../outside.jpg'}), '')
  assert.equal(assetPreviewUrl({file: 'note.html'}), '')
  assert(assetPreviewUrl({file: 'old asset.png'}).includes('old%20asset.png'))
})

test('idle panes do not poll each active tick, while real tool results and visible running jobs stay current', async t => {
  t.mock.timers.enable({apis: ['Date','setTimeout']})
  const listeners = new Set()
  let revision = 0, entries = [], busy = false, reads = 0
  const source = {
    getSnapshot: () => ({ revision, change: { entries } }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const sessions = {binding: () => ({ eventSource: source })}
  const visibility = new EventTarget()
  const event = type => {
    revision++
    entries = [{event:{type}}]
    for (const fn of listeners) fn()
  }
  const tick = async ms => { t.mock.timers.tick(ms); await Promise.resolve() }
  const stop = watchStudioResult({sessions,sessionId:'mine',visibility,isBusy:()=>busy,read:async()=>{reads++}})
  await tick(0)
  for(let i=0;i<29;i++){ event('assistant/live-chunk'); await tick(500) }
  assert.equal(reads,1)
  await tick(500)
  assert.equal(reads,2)
  busy=true
  event('tool/result');event('turn/end')
  await tick(100);assert.equal(reads,3)
  await tick(2000);assert.equal(reads,4)
  visibility.hidden=true;visibility.dispatchEvent(new Event('visibilitychange'))
  event('user/message');await tick(20000);assert.equal(reads,4)
  visibility.hidden=false;visibility.dispatchEvent(new Event('visibilitychange'))
  await tick(100);assert.equal(reads,5)
  stop();event('tool/result');await tick(20000)
  assert.equal(reads,5)
  assert.equal(listeners.size,0)
})

test('a completion arriving during a slow result read triggers one trailing read after the first finishes', async t => {
  t.mock.timers.enable({apis: ['Date','setTimeout']})
  let wake, finish, count = 0, revision=0
  const source = {getSnapshot:()=>({revision,change:{entries:[{event:{type:'job/settled'}}]}}),subscribe(fn){wake=fn;return ()=>{}}}
  const stop=watchStudioResult({sessions:{binding:()=>({eventSource:source})}, sessionId:'mine', visibility:new EventTarget(), isBusy:()=>false,
    read(){count++;return new Promise(resolve=>{finish=resolve})}})
  revision++;wake();revision++;wake()
  t.mock.timers.tick(1000)
  assert.equal(count,1)
  finish();await Promise.resolve();t.mock.timers.tick(100)
  assert.equal(count,2)
  stop();finish();await Promise.resolve();t.mock.timers.tick(20000)
  assert.equal(count,2)
})

test('a replaced native event source wakes an idle pane without double-reading it on mount', async t => {
  t.mock.timers.enable({apis: ['Date','setTimeout']})
  let reconnect, reads=0, disconnects=0
  const source=()=>({getSnapshot:()=>({revision:99}),subscribe:()=>()=>{disconnects++}})
  let current=source()
  const sessions={binding:()=>({eventSource:current}),list:{subscribe(fn){reconnect=fn;return ()=>{}}}}
  const stop=watchStudioResult({sessions,sessionId:'mine',visibility:new EventTarget(),read:async()=>{reads++},isBusy:()=>false})
  await Promise.resolve()
  t.mock.timers.tick(200);await Promise.resolve()
  assert.equal(reads,1)
  current=undefined;reconnect();current=source();reconnect()
  t.mock.timers.tick(100);await Promise.resolve()
  assert.equal(reads,2)
  stop()
})

test('panel references read actual preview bytes from this project and reject assets in other projects', async t => {
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const folder=await mkdtemp(join(tmpdir(),'studio-image-refs-'))
  t.after(()=>rm(folder,{recursive:true,force:true}))
  const previous=process.env.DSH_HOME
  let storage
  try {
    process.env.DSH_HOME=folder
    storage=await import('../src/studios/image/src/store.js?isolated-reference-test')
  } finally {
    if(previous===undefined)delete process.env.DSH_HOME
    else process.env.DSH_HOME=previous
  }
  await mkdir(storage.ASSETS_DIR,{recursive:true})
  const bytes=Buffer.from([255,216,255,220,1,2,3,4,255,217])
  await writeFile(join(storage.ASSETS_DIR,'shared.jpg'),bytes)
  const asset={id:'shared',file:'shared.jpg',mime:'image/jpeg'}
  const picked={id:'mine',projectId:'one',generations:[]}
  const state={projects:[{id:'one',references:[]}],sessions:[picked,
    {id:'sibling',projectId:'one',generations:[{assets:[asset]}]},
    {id:'foreign',projectId:'two',generations:[{assets:[{...asset,id:'private'}]}]}]}
  const uploaded='data:image/png;base64,iVBORw0K'
  assert.deepEqual(await storage.panelReferences(state,[uploaded,{assetId:'shared'}],picked),
    [uploaded,'data:image/jpeg;base64,'+bytes.toString('base64')])
  await assert.rejects(()=>storage.panelReferences(state,[{assetId:'private'}],picked),/重新选择/)
})

test('style covers keep the same image validation for display and for model inputs', async t => {
  const { readStyleImage } = await import('../src/studios/image/src/styles-lib.js')
  const {mkdtemp,copyFile,realpath,symlink,writeFile,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const dir=await mkdtemp(join(tmpdir(),'studio-style-cover-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const sample=new URL('../src/studios/image/assets/starter-covers/style-studio-product.jpg',import.meta.url)
  await copyFile(sample,join(dir,'cover.jpg'))
  await writeFile(join(dir,'invalid.jpg'),'not an image')
  await symlink(sample,join(dir,'linked.jpg'))
  const path=await realpath(join(dir,'cover.jpg'))
  const preview=await readStyleImage({dir},'cover.jpg',true)
  assert.equal(new URL(preview,'http://localhost/').searchParams.get('path'),path)
  assert((await readStyleImage({dir},'cover.jpg')).startsWith('data:image/jpeg;base64,'))
  for (const file of ['invalid.jpg','linked.jpg','../outside.jpg']) {
    assert.equal(await readStyleImage({dir},file,true),'')
  }
})
test('只释放已离场的播放器；切换失败、只收起页面和重新挂载同一元素均可继续播放', async t => {
  let changed, pending = []
  const original = globalThis.MutationObserver
  globalThis.MutationObserver = class {
    constructor(callback) { changed = callback }
    observe() {}
    takeRecords() { return pending }
    disconnect() {}
  }
  t.after(() => { if (original) globalThis.MutationObserver = original; else delete globalThis.MutationObserver })
  const player = () => ({
    isConnected:true, src:'file', releases:0, matches:() => true,
    hasAttribute() { return Boolean(this.src) },
    pause() { this.paused = true }, removeAttribute() { delete this.src },
    load() { this.releases++ },
  })
  const video = player(), audio = player(), neverStarted = player()
  const canvas = {querySelectorAll:() => [audio]}
  const stop = watchPreviewMedia(canvas)
  changed([{removedNodes:[audio]}])
  assert.equal(video.releases + audio.releases, 0)
  video.isConnected = false
  changed([{removedNodes:[video]}])
  assert.equal(video.paused, true)
  assert.equal(video.src, undefined)
  assert.equal(video.releases, 1)
  // A media node can be inserted and removed again before its first loadstart.
  neverStarted.isConnected = false
  pending = [{removedNodes:[{isConnected:false,matches:()=>false,querySelectorAll:()=>[neverStarted]}]}]
  stop()
  audio.isConnected = false
  await Promise.resolve()
  assert.equal(audio.releases, 1)
  assert.equal(neverStarted.releases, 1)
  assert.equal(video.releases, 1)

  const retained = player()
  pending = []
  watchPreviewMedia({querySelectorAll:() => [retained]})()
  await Promise.resolve()
  assert.equal(retained.src, 'file')
  assert.equal(retained.releases, 0)
})
