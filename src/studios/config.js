import { join } from 'node:path'
import { homedir } from 'node:os'

// Keep the original package defaults. A custom creator-desk directory contains
// the editorial drafts and does not own the studios' historical data.
export function studioConfigs(config = {}) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const video = {
    ...config.video,
    roots: config.video?.roots ?? ['~/Hypit'],
    talkingHead: {
      ...config.video?.talkingHead,
      directory: config.video?.talkingHead?.directory ?? join(home, 'wanggan-talking-head'),
    },
  }
  return { voice: config.voice ?? {}, image: config.image ?? {}, video }
}
