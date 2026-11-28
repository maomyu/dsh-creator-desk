import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DeskStore } from '../src/desk.js'

test('reference analysis reuses its handed-off materials without losing independent slots', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-spare-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const desk = new DeskStore(dir)
  const { id } = await desk.openDraft({ title: 'a', platform: 'douyin' })
  const data = Buffer.from('89504e470d0a1a0a00000000000000000000','hex')
  const add = (source, extra = {}) => desk.addMedia(id, { platform: 'douyin', role: 'spare', autoSpare: true, data, source, ...extra })
  const first = await add('take')
  assert.equal((await add('take',{reuseSpare:true})).id,first.id)
  assert.notEqual((await add('take')).slot,first.slot)
  assert.equal((await add('take',{platform:'xiaohongshu',reuseSpare:true})).slot,0)
  const twins = await Promise.all([add('new',{reuseSpare:true}),add('new',{reuseSpare:true})])
  assert.equal(twins[0].id,twins[1].id)
  const pair = await Promise.all([add('left'),add('right')])
  assert.notEqual(pair[0].slot,pair[1].slot)
  assert.equal((await add('take',{role:'asset',slot:9,reuseSpare:true})).slot,9)
})

test('last real spare slot publishes only the winning file and leaves no temp or rejected bytes', async t => {
  const { readdir, readFile } = await import('node:fs/promises')
  const dir = await mkdtemp(join(tmpdir(), 'desk-full-'))
  t.after(() => rm(dir, {recursive:true,force:true}))
  const desk = new DeskStore(dir)
  const {id} = await desk.openDraft({title:'full',platform:'douyin'})
  const add = n => desk.addMedia(id,{platform:'douyin',role:'spare',autoSpare:true,source:String(n),
    data:Buffer.concat([Buffer.from('89504e470d0a1a0a00000000000000000000','hex'),Buffer.from([n])])})
  for(let i=0;i<40;i++) await add(i)
  const ends = await Promise.allSettled([add(40),add(41)])
  assert.deepEqual(ends.map(r=>r.status).sort(),['fulfilled','rejected'])
  assert.equal(ends.find(r=>r.reason).reason.code,'TOO_MANY')
  await assert.rejects(add(42),{code:'TOO_MANY'})
  const rows = (await desk.draft(id)).media
  assert.equal(new Set(rows.map(m=>m.slot)).size,41)
  for(const row of rows) assert.equal((await readFile(row.path)).length,row.bytes)
  assert.deepEqual((await readdir(join(dir,'media',id))).sort(),rows.map(r=>r.file).sort())
})
