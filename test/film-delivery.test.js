import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allowFilmDelivery, isFilmDeliveryTurn } from '../src/publish/film-delivery.js'
import { ownerToolFactory } from '../src/publish/owner.js'

const id = 'session-media', job = 'bash-1111111111111111', nextJob = 'bash-2222222222222222'
const event = (type, data) => ({ type, data, time: Date.UTC(2026, 10, 1) })
const start = turn => event('turn/start', { turn })
const end = (turn, kind = 'completed') => event('turn/end', { turn, reason: { kind } })
const call = (turn, callId, name) => event('tool/call', { turn, callId, name })
const receipt = (jobId, callId, owner = id) => ({
  jobId, owner, kind: 'bash', toolCall: { callId }, status: 'completed', cause: 'producer', producerReported: true,
})
const message = jobId => ({
  id: 'notice-' + jobId, role: 'user', source: { kind: 'tool-jobs', form: 'notice' },
  content: [{ type: 'text', text: `background job ${jobId} finished [status: completed]` }],
})
const deliver = (turn, jobId, fromCall) => {
  const msg = message(jobId)
  return [event('job/settled', receipt(jobId, fromCall)), event('agent/inbox/spliced', { inserted: [msg] }),
    start(turn), event('user/message', msg)]
}
const ownerMessage = { source: { kind: 'user', rpcId: 'native-owner-request' } }
const opening = () => [start(1), event('user/message', ownerMessage),
  call(1, 'render', 'bash'), event('job/registered', receipt(job, 'render')), end(1)]
const events = () => [...opening(), ...deliver(2, job, 'render'),
  call(2, 'finalize', 'bash'), event('job/registered', receipt(nextJob, 'finalize')), end(2),
  ...deliver(3, nextJob, 'finalize'), event('user/message', { source: { kind: 'skill-catalog' } }),
  call(3, 'attach', 'desk_origin')]
const session = (log, options) => ({ id, snapshotEvents: () => log, ...options })

test('a producer-confirmed background render can finish an owner request across several turns', () => {
  assert(isFilmDeliveryTurn(session(events()), 'attach'))
})

test('media delivery requires the native inbox, original owner turn, and actual successful job', () => {
  const known = events()
  const cases = [
    known.filter(e => e.type !== 'agent/inbox/spliced'),
    known.filter(e => e.type !== 'job/registered'),
    known.map(e => e.type === 'job/settled' ? event(e.type, { ...e.data, owner: 'another-chat' }) : e),
    known.map(e => e.type === 'job/settled' ? event(e.type, { ...e.data, status: 'failed' }) : e),
    known.map(e => e.type === 'job/settled' ? event(e.type, { ...e.data, producerReported: false }) : e),
    known.map(e => e.data === ownerMessage ? event(e.type, { source: { kind: 'user', rpcId: 'im:external' } }) : e),
    known.map(e => e.data === ownerMessage ? event(e.type, { source: { kind: 'schedule' } }) : e),
    known.map(e => e.data === ownerMessage ? event(e.type, { source: { kind: 'user' } }) : e),
    known.map(e => e.type === 'turn/end' && e.data.turn === 1 ? end(1, 'cancelled') : e),
    [...opening(), start(2), event('user/message', { source: { kind: 'user', rpcId: 'newer-request' } }),
      end(2), ...deliver(3, job, 'render'), call(3, 'attach', 'desk_origin')],
  ]
  for (const log of cases) assert.equal(isFilmDeliveryTurn(session(log), 'attach'), false)
  assert.equal(isFilmDeliveryTurn(session(known, { header: { origin: 'subagent' } }), 'attach'), false)
})

test('the grant can only place a validated film in the same active video draft', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'creator-film-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'final.mp4')
  await writeFile(file, Buffer.from([0,0,0,24, ...Buffer.from('ftypisom')]))
  const desk = {
    readSessionOwner: async sid => sid === id ? 'draft-1' : '',
    draft: async () => ({ id: 'draft-1', sessionId: id, platform: 'douyin', kinds: { douyin: { form: 'video', way: 'clone' } } }),
  }
  const exec = { agent: { session: session(events()) }, callId: 'attach' }
  const args = { op: 'attach', role: 'film', file, draftId: 'draft-1', platform: 'douyin' }
  const define = ownerToolFactory(value => value, () => false, (name, args, exec) =>
    allowFilmDelivery({ desk, name, args, exec }).catch(() => false))
  const tool = name => define({ name, execute: () => 'saved' })
  assert.equal(await tool('desk_origin').execute(args, exec), 'saved')

  for (const [name, input, caller] of [
    ['desk_export', args, exec],
    ['desk_origin', { ...args, op: 'read' }, exec],
    ['desk_origin', { ...args, role: 'audio' }, exec],
    ['desk_origin', { ...args, title: '另一个稿' }, exec],
    ['desk_origin', { ...args, draftId: undefined }, exec],
    ['desk_origin', { ...args, platform: undefined }, exec],
    ['desk_origin', { ...args, draftId: 'draft-2' }, exec],
    ['desk_origin', { ...args, platform: 'xiaohongshu' }, exec],
    ['desk_origin', args, { ...exec, agent: { ...exec.agent, ctx: { invocation: { peer: { principal: { kind: 'guest' } } } } } }],
  ]) {
    assert.equal(JSON.parse(await tool(name).execute(input, caller)).error.code, 'OWNER_REQUIRED')
  }
  await writeFile(file, 'arbitrary file, not a movie')
  assert.equal(JSON.parse(await tool('desk_origin').execute(args, exec)).error.code, 'OWNER_REQUIRED')
})
