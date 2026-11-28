import { studioConfigs } from './config.js'
import * as VoiceStudio from './voice/src/host.js'
import VideoStudio from './video/src/host.js'
import ImageStudio from './image/src/host.js'

// Cordis owns the child fibers and their services, routes and subscriptions.
export function attachStudios(ctx, config) {
  const { voice, video, image } = studioConfigs(config)
  ctx.plugin(VoiceStudio, voice)
  ctx.plugin(VideoStudio, video)
  ctx.plugin(ImageStudio, image)
}
