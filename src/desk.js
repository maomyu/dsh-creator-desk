/**
 * 自媒体工作台的资料入口：选题、稿子、素材、排期、会话和复盘共用
 * 一个 desk.json 与一个写队列。方法按领域放在 store/ 下，这里只拼装。
 */
import { DeskStoreCore, MEDIA_ROLES, MODES, cleanDirections, cleanSample, cleanTopic, kickoffOf, longestShared, narrationHistory, need, sniffMedia, DeskError } from './store/core.js'
import { PLATFORMS } from './platforms.js'
import { ideas } from './store/ideas.js'
import { drafts } from './store/drafts.js'
import { media } from './store/media.js'
import { schedule } from './store/schedule.js'
import { session } from './store/session.js'
import { narrationLines, narrationScript, narrationStale, cleanScriptBinding } from './narration.js'

export { MEDIA_ROLES, MODES, PLATFORMS, cleanDirections, cleanSample, cleanTopic, kickoffOf, longestShared, narrationHistory, need, sniffMedia, DeskError,
  narrationLines, narrationScript, narrationStale, cleanScriptBinding }

export class DeskStore extends DeskStoreCore {}
Object.assign(DeskStore.prototype, ideas, drafts, media, schedule, session)
