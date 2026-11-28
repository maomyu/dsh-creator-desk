import {basename, join} from 'node:path'
import {stat} from 'node:fs/promises'
import {ensureRoot, LIMITS, readProjectDetail} from './store.js'
import {requireMediaDesk} from './media-desk.js'

export function currentUserText(events) {
  const latest = events.findLast(event => event.type === 'user/message' &&
    event.data.source?.kind === 'user' && !event.data.source.rpcId?.startsWith('dsh-wb:v1:'))
  return latest?.data.content?.filter(part => part.type === 'text').map(part => part.text).join('\n') || ''
}

export function requireProjectIntent(confirmed, events) {
  if (confirmed !== true || !currentUserText(events).trim()) {
    throw Error('先在对话里确认用户要新建视频项目或导入制作。')
  }
}

export function confirmedFootage(events) {
  const text = currentUserText(events)
  if (/不授权|无权|没有授权|不能使用|仍需授权|未授权/u.test(text)) return false
  return /我(?:已)?授权(?:你|使用)|我(?:已)?确认(?:有权|拥有|已获)|我自己拍的|我拍摄的|我本人(?:拍摄|录制)|已(?:获得|取得).{0,12}授权/u.test(text)
}

export async function saveScanRoots(host, roots, request) {
  if (!roots?.length || roots.length > LIMITS.roots) throw Error('请提供要扫描的目录。')
  const checked = []
  for (const root of roots) {
    if (typeof root !== 'string' || !/^(\/|~\/)/u.test(root) || !request.includes(root))
      throw Error('请在对话里写出要加入的完整目录路径。')
    const directory = await ensureRoot(root, {create:false})
    if (!directory.ok) throw Error(directory.error)
    checked.push(directory.path)
  }
  const unique = [...new Set(checked)]
  await host.handoffState().setRoots(unique)
  host.lastRoots = unique
  return unique
}

/**
 * 一条视频用到的素材。5a 第 7 项：文件在就带 file 和 kind（video / audio / image），右侧素材区能就地播放。
 */
export async function workbenchAssets(host, object, desk) {
  if (object.kind === 'clip') {
    const id = object.id.slice(5)
    const {assets} = await host.clips.images.list(id)
    const root = host.clips.store.root(id)
    const project = await host.clips.store.get(id).catch(() => null)
    const films = (project?.versions || []).map(v => ({title:v.label || '版本', summary:'做好的版本', file:join(root, 'outputs', v.id + '.mp4'), kind:'video'}))
    return withFiles([
      {title:'原片', summary:'当前口播导入的视频', file:join(root, 'assets/master.mp4'), kind:'video'},
      {title:'原声', summary:'原片里的声音', file:join(root, 'assets/master.mp4'), kind:'audio'},
      ...films,
      ...assets.filter(row => row.active && row.status === 'ready').map(row => ({title:row.title, summary:'正在使用的画面素材', file:row.path, kind:'image'})),
    ])
  }
  if (object.kind === 'remake') {
    const draft = await (desk ?? requireMediaDesk()).draft(object.draftId)
    const platform = object.platform
    const audio = draft.remake?.[platform]?.audio || {}
    const film = draft.videos?.[platform + ':clone']
    return withFiles([
      ...(draft.refs?.[platform]?.video ? [{title:'原片', summary:'复刻使用的参考视频', file:draft.refs[platform].video, kind:'video'}] : []),
      ...(film?.path ? [{title:'成片 v' + (film.version || 1), summary:film.review ? '待你看' : '已挂回稿子', file:film.path, kind:'video'}] : []),
      ...(audio.narration?.file ? [{title:'旁白', summary:audio.narration.label || '已添加', file:audio.narration.file, kind:'audio'}] : []),
      ...(audio.bgm?.file ? [{title:'配乐', summary:audio.bgm.label || '已添加', file:audio.bgm.file, kind:'audio'}] : []),
      ...(draft.media || []).filter(row => row.platform === platform && row.role === 'asset').map(row => ({
        title:row.label || '第 '+(row.slot+1)+' 镜', summary:'已添加的画面素材', file:row.path, kind:/^video\//u.test(row.mime || '') ? 'video' : 'image',
      })),
    ])
  }
  if (object.kind !== 'project') return []
  const detail = await readProjectDetail(object.path)
  return withFiles(detail.results.map(row => ({title:basename(row.rel), summary:'项目输出', file:join(object.path, row.rel), kind:/\.(mp4|mov|webm)$/iu.test(row.rel) ? 'video' : /\.(wav|mp3|m4a)$/iu.test(row.rel) ? 'audio' : /\.(png|jpe?g|webp)$/iu.test(row.rel) ? 'image' : ''})))
}

async function withFiles(rows) {
  return Promise.all(rows.map(async row => {
    if (!row.file) return row
    const ok = await stat(row.file).then(info => info.isFile(), () => false)
    return ok ? row : {title:row.title, summary:row.summary}
  }))
}
