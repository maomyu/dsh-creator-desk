import React, { useEffect, useState } from 'react'
import { ResultTabs } from '../../../ResultTabs.jsx'
import { Narration, Samples, fileUrl } from '../voice-pages.jsx'
import { stageSeparate } from './voice-model.js'

const views = [['narration', '分段配音'], ['tracks', '人声分离'], ['voices', '音色']]

function VoiceLibrary({ api, samples, sourceLink, suggest }) {
  const [voices, setVoices] = useState(null), [error, setError] = useState(''), [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    setError('')
    api({op: 'voices'}).then(data => { if (live) setVoices(data.voices || []) })
      .catch(cause => { if (live) setError(cause.message) })
    return () => { live = false }
  }, [api, attempt])
  return <div className="rs-columns">
    <section className="rs-tag">
      <h3>可用音色</h3>
      {error ? <p role="alert">{error} <button className="rs-action" onClick={() => retry(n => n + 1)}>重试</button></p>
        : !voices ? <p role="status">正在读取音色…</p> : !voices.length && <p>还没有可用音色。</p>}
      {voices?.map(voice => <div className="rs-track" key={voice.voiceId}>
        <b>{voice.label}</b>{voice.description && <small>{voice.description}</small>}
        {fileUrl(voice.preview) && <audio aria-label={'试听' + voice.label} controls preload="none" src={fileUrl(voice.preview)}/>}
        {suggest && <span><button type="button" className="rs-action" onClick={() => suggest('给这段旁白使用「' + voice.label + '」音色。')}>在对话里使用</button></span>}
      </div>)}
    </section>
    <div className="rs-panel">{samples.length ? <Samples samples={samples} sourceLink={sourceLink} /> : <><h3>声音样本</h3><p>这段对话还没有录音样本。</p></>}</div>
  </div>
}

function Separation({ row, cancel, sourceLink }) {
  const { source, tracks, stageLabel, separatedAt, note } = stageSeparate([row])
  if (row.status === 'done' && fileUrl(row.mix)) tracks.unshift({id:'mix', label:'混音', file:row.mix})
  return <div className="rs-columns" data-testid="bench-voice-separate" data-part="separation" data-separation={row.id}>
    <section className="rs-panel"><h3>分轨试听</h3>
      {tracks.map(track => <div key={track.id} className="rs-track" data-testid="separate-track"><b>{track.label}</b>
        <audio controls preload="none" aria-label={'试听' + track.label} src={fileUrl(track.file)}/>
        <span><a className="rs-action" href={fileUrl(track.file)} download={track.file.split('/').at(-1)}>保存{track.label}</a></span>
      </div>)}
      {!tracks.length && <p role="status">{note || stageLabel || (row.status === 'done' ? '没有可播放的音轨。' : '等待分离结果。')}</p>}
      {cancel && <button type="button" className="rs-action" onClick={cancel}>停止分离</button>}
    </section>
    <aside className="rs-panel"><h3>素材来源</h3><p>{source.title}</p>{separatedAt && <small>{separatedAt}</small>}
      {sourceLink(row.provenance)}</aside>
  </div>
}

export function VoiceStage({ api, data, refresh, canOpenSource, openSource, suggest }) {
  const [selected, select] = useState(null), [error, setError] = useState('')
  const action = async run => {
    setError('')
    try { await run() } catch (cause) { setError(cause.message) }
  }
  const sourceLink = source => canOpenSource?.(source)
    ? <button className="vo-source-link" type="button" onClick={() => action(() => openSource(source))}>回到来源对话</button> : null
  const narrations = data?.narrations || [], separations = data?.separations || [], samples = data?.samples || []
  const tab = selected || (narrations.length ? 'narration' : separations.length ? 'tracks' : samples.length ? 'voices' : 'narration')
  return <div className="rs-view vo-results" data-wb="voice" data-stage="" onPlayCapture={e => {
    for (const media of e.currentTarget.querySelectorAll('audio')) if (media !== e.target) media.pause()
  }}>
    <ResultTabs label="声音成果视图" items={views} active={tab} onChange={select} parts={{
      narration: narrations.length ? 'versions segs voice' : '', tracks: separations.length ? 'separation' : '',
    }}/>
    {error && <p className="vo-error" role="alert">{error}</p>}
    {tab === 'narration' && (narrations.length ? narrations.map(n => <section key={n.id} className="vo-result vo-sheet">
      {sourceLink(n.source)}<Narration data={n} call={api} refresh={refresh} objectId={n.id} suggest={suggest && (text => action(() => suggest(text)))}/>
    </section>) : <div className="rs-tag"><h3>分段旁白</h3><p>在对话里贴上要朗读的文字，配好的旁白会出现在这里。</p></div>)}
    {tab === 'tracks' && (separations.length ? separations.map(row => <Separation key={row.id} row={row} sourceLink={sourceLink}
      cancel={row.canCancel && row.status === 'running' ? () => action(async () => { await api({ op:'cancel-separation', id:row.id }); await refresh?.() }) : undefined}/>)
      : <section className="rs-panel"><h3>分轨试听</h3><p>把音频或视频拖进对话，分离后可在这里试听人声和伴奏。</p></section>)}
    {tab === 'voices' && <VoiceLibrary api={api} samples={samples} sourceLink={sourceLink} suggest={text => action(() => suggest(text))}/>}
  </div>
}
export default VoiceStage
