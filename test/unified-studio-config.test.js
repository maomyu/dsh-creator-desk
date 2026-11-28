import { strict as assert } from 'node:assert'
import { homedir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { studioConfigs } from '../src/studios/config.js'

test('moving editorial drafts does not move the voice, image or talking-head store', () => {
  const defaults = studioConfigs()
  assert.deepEqual(studioConfigs({ directory: '/custom/creator' }), defaults)
  assert.deepEqual(defaults.voice, {})
  assert.deepEqual(defaults.image, {})
  assert.equal(defaults.video.talkingHead.directory,
    join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'wanggan-talking-head'))
})

test('individual studio overrides keep their original meaning', () => {
  const config = {
    voice: { directory: '/my-voice' },
    image: { installSkills: false },
    video: { roots: ['/my-films'], talkingHead: { directory: '/my-clips' } },
  }
  assert.deepEqual(studioConfigs(config), config)
})
