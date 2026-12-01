import { filmOf, kindOf, studioOf } from './flow.js'
import { ORIGINAL_MEDIA_PATH } from './local-file.js'

// The default player already renders the current film. Supply previous local
// files to the existing disclosure, which mounts a player only when expanded.
export function filmHistoryRow(draft, platform, urlFor, existing) {
  const film = filmOf(draft, platform)
  if (!film?.path) return
  const {way} = kindOf(draft,platform)
  const seen = new Set([film.path])
  const otherPaths = new Set()
  for (const [key,other] of Object.entries(draft.videos || {}))
    if (key.startsWith(platform + ':') && key !== platform + ':' + way) otherPaths.add(other?.path)
  const legacy = draft.videos?.[platform] || (platform === 'douyin' && draft.video)
  const studio = draft.jobs?.[platform]?.studio
  if (legacy && ((legacy.way && legacy.way !== way) || (!legacy.way && studio && studio !== studioOf(way)))) otherPaths.add(legacy.path)
  const history = []
  const films = (draft.media || []).filter(m => m.platform === platform && m.role === 'video' && m.path &&
    (!m.way || m.way === way)).sort((a,b) => (b.at || '').localeCompare(a.at || ''))
  for (const item of films) {
    if (seen.has(item.path) || (!item.way && otherPaths.has(item.path))) continue
    seen.add(item.path)
    history.push({kind:'video',src:urlFor(item.path,ORIGINAL_MEDIA_PATH),name:item.source || item.file || '历史成片'})
  }
  if (!history.length) return
  const row = existing || {key:'video:0',label:'成片',agent:'视频 Agent',tasks:[]}
  const name = film.name || films.find(m => m.path === film.path)?.source || '成片'
  const latest = row.tasks.at(-1)
  const current = '当前成片 · ' + name
  const sameDelivered = Boolean(latest && latest.name === name && !latest.error && latest.state === '已回填')
  const status = latest && [latest.state, latest.name, latest.error].filter(Boolean).join(' · ')
  const production = sameDelivered ? `已回填 · ${current}` : [status, current].filter(Boolean).join(' ｜ ')
  return {...row,production,history}
}
