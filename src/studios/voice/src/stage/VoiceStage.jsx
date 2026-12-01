import React, { useEffect, useState } from 'react'
import { ResultTabs } from '../../../ResultTabs.jsx'
import { BIcon } from '../../../../boardui/boardui-icons.jsx'
import { Narration, Samples, fileUrl } from '../voice-pages.jsx'
import { stageSeparate } from './voice-model.js'

const views = [['narration', '分段配音'], ['tracks', '人声分离']]

const TRACK_ICONS = {
  mix: 'audio',
  vocal: 'mic',
  bgm: 'headphones',
}

function VoiceLibrary({ api, samples, sourceLink, suggest, onBack }) {
  const [voices, setVoices] = useState(null)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)

  useEffect(() => {
    let live = true
    setError('')
    api({ op: 'voices' })
      .then(data => { if (live) setVoices(data.voices || []) })
      .catch(cause => { if (live) setError(cause.message) })
    return () => { live = false }
  }, [api, attempt])

  return (
    <div className="vo-library">
      <header className="vo-lib-head">
        <div className="vo-lib-title">
          <span className="vo-lib-ico"><BIcon name="mic" size={16} className="sm" /></span>
          <div>
            <h3>音色库</h3>
            <p>试听可用音色或将音色应用到当前旁白</p>
          </div>
        </div>
        {onBack && (
          <button type="button" className="b-btn sm secondary vo-lib-back" onClick={onBack}>
            <BIcon name="chev-l" size={14} className="xs" />
            <span>返回当前任务</span>
          </button>
        )}
      </header>

      <div className="vo-split">
        <section className="vo-card">
          <div className="vo-card-head">
            <h3>可用音色</h3>
            {voices && <span className="b-status neutral num">{voices.length}</span>}
          </div>

          {error ? (
            <div className="b-notice err" role="alert">
              <BIcon name="alert" size={16} className="sm" />
              <span>{error}</span>
              <button type="button" className="vo-notice-btn" onClick={() => retry(n => n + 1)}>重试</button>
            </div>
          ) : !voices ? (
            <div className="vo-loading" role="status">
              <span className="b-spinner" aria-hidden="true" />
              <span>正在读取音色…</span>
            </div>
          ) : !voices.length ? (
            <p className="vo-muted">还没有可用音色。可以在对话里上传授权样本建立你的专属音色。</p>
          ) : (
            <div className="vo-track-list">
              {voices.map(voice => {
                const previewUrl = fileUrl(voice.preview)
                return (
                  <div className="vo-track-card" key={voice.voiceId}>
                    <div className="vo-track-head">
                      <div className="vo-track-title">
                        <b>{voice.label}</b>
                        {voice.mine && <span className="b-status blue">我的声音</span>}
                        {voice.mine && voice.state === 'training' && <span className="b-status yellow">训练中</span>}
                        {voice.mine && voice.state === 'failed' && <span className="b-status rose">未练成</span>}
                      </div>
                      {suggest && (
                        <button
                          type="button"
                          className="b-btn sm primary vo-use-btn"
                          onClick={() => suggest('给这段旁白使用「' + voice.label + '」音色。')}
                        >
                          在对话里使用
                        </button>
                      )}
                    </div>
                    {voice.description && <small className="vo-muted">{voice.description}</small>}
                    {previewUrl && <audio aria-label={'试听' + voice.label} controls preload="none" src={previewUrl} />}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {samples.length ? (
          <Samples samples={samples} sourceLink={sourceLink} />
        ) : (
          <section className="vo-card vo-empty-card">
            <div className="vo-card-head">
              <h3>声音样本</h3>
            </div>
            <p className="vo-muted">这段对话还没有录音样本。</p>
          </section>
        )}
      </div>
    </div>
  )
}

function Separation({ row, cancel, sourceLink }) {
  const { source, tracks, stageLabel, separatedAt, note, status } = stageSeparate([row])
  if (row.status === 'done' && fileUrl(row.mix)) tracks.unshift({ id: 'mix', label: '混音', file: row.mix })
  const statusBadge = status === 'ready'
    ? { tone: 'lime', label: '已分轨' }
    : status === 'running'
      ? { tone: 'blue', label: stageLabel || '分离中', spin: true }
      : note
        ? { tone: 'rose', label: '未完成' }
        : { tone: 'neutral', label: '等待中' }

  return (
    <div className="vo-split" data-testid="bench-voice-separate" data-part="separation" data-separation={row.id}>
      <section className="vo-card">
        <div className="vo-card-head">
          <h3>分轨试听</h3>
          <span className={`b-status ${statusBadge.tone}`}>
            {statusBadge.spin && <span className="b-spinner vo-mini-spin" aria-hidden="true" />}
            <span>{statusBadge.label}</span>
          </span>
        </div>

        {tracks.length > 0 ? (
          <div className="vo-track-list">
            {tracks.map(track => {
              const href = fileUrl(track.file)
              return (
                <div key={track.id} className="vo-track-card" data-testid="separate-track">
                  <div className="vo-track-head">
                    <div className="vo-track-title">
                      <span className="vo-track-ico">
                        <BIcon name={TRACK_ICONS[track.id] || 'audio'} size={15} className="xs" />
                      </span>
                      <b>{track.label}</b>
                      {track.note && <small className="vo-muted">{track.note}</small>}
                    </div>
                    <a className="b-btn sm secondary vo-action-link" href={href} download={track.file.split('/').at(-1)}>
                      <BIcon name="download" size={14} className="xs" />
                      <span>保存{track.label}</span>
                    </a>
                  </div>
                  <audio controls preload="none" aria-label={'试听' + track.label} src={href} />
                </div>
              )
            })}
          </div>
        ) : (
          <div className={note ? 'b-notice err' : 'vo-loading'} role="status">
            {status === 'running' && <span className="b-spinner" aria-hidden="true" />}
            {note && <BIcon name="alert" size={16} className="sm" />}
            <span>{note || stageLabel || (row.status === 'done' ? '没有可播放的音轨。' : '等待分离结果。')}</span>
          </div>
        )}

        {cancel && (
          <div className="vo-card-foot">
            <button type="button" className="b-btn sm secondary vo-danger-btn" onClick={cancel}>
              <BIcon name="x" size={14} className="xs" />
              <span>停止分离</span>
            </button>
          </div>
        )}
      </section>

      <aside className="vo-card vo-meta-card">
        <div className="vo-card-head">
          <h3>素材来源</h3>
          {source.platform && <span className="b-status neutral">{source.platform}</span>}
        </div>
        <p className="vo-source-title">{source.title}</p>
        {separatedAt && <small className="vo-muted num">{separatedAt}</small>}
        {sourceLink(row.provenance)}
      </aside>
    </div>
  )
}

export function VoiceStage({
  api,
  data,
  refresh,
  canOpenSource,
  openSource,
  suggest,
  tab: controlledTab,
  onTabChange,
  onCloseLibrary,
}) {
  const [localSelected, setLocalSelected] = useState(null)
  const [error, setError] = useState('')
  const action = async run => {
    setError('')
    try { await run() } catch (cause) { setError(cause.message) }
  }
  const sourceLink = source => canOpenSource?.(source)
    ? (
      <button className="vo-source-link" type="button" onClick={() => action(() => openSource(source))}>
        <BIcon name="external" size={13} className="xs" />
        <span>回到来源对话</span>
      </button>
    )
    : null
  const narrations = data?.narrations || []
  const separations = data?.separations || []
  const samples = data?.samples || []
  const defaultTaskTab = narrations.length ? 'narration' : separations.length ? 'tracks' : 'narration'
  const isControlled = controlledTab !== undefined && typeof onTabChange === 'function'
  const tab = isControlled ? controlledTab : (localSelected || defaultTaskTab)
  const selectTab = next => {
    if (isControlled) onTabChange(next)
    else setLocalSelected(next)
  }
  const closeLibrary = () => {
    if (onCloseLibrary) onCloseLibrary()
    else selectTab(defaultTaskTab)
  }

  return (
    <div
      className="rs-view vo-results"
      data-wb="voice"
      data-stage=""
      onPlayCapture={e => {
        for (const media of e.currentTarget.querySelectorAll('audio')) if (media !== e.target) media.pause()
      }}
    >
      <ResultTabs
        label="声音成果视图"
        items={views}
        active={tab}
        onChange={selectTab}
        parts={{
          narration: narrations.length ? 'versions segs voice' : '',
          tracks: separations.length ? 'separation' : '',
        }}
      />

      {error && (
        <div className="b-notice err vo-error" role="alert">
          <BIcon name="alert" size={16} className="sm" />
          <span>{error}</span>
        </div>
      )}

      {tab === 'narration' && (
        narrations.length ? narrations.map(n => (
          <section key={n.id} className="vo-result vo-sheet">
            {sourceLink(n.source)}
            <Narration
              data={n}
              call={api}
              refresh={refresh}
              objectId={n.id}
              suggest={suggest && (text => action(() => suggest(text)))}
            />
          </section>
        )) : (
          <section className="vo-card vo-empty-card">
            <div className="vo-card-head">
              <span className="vo-empty-ico"><BIcon name="waveform" size={18} /></span>
              <h3>分段旁白</h3>
            </div>
            <p className="vo-muted">在对话里贴上要朗读的文字，配好的整段版本和逐句音频会出现在这里。</p>
            {suggest && (
              <div className="vo-empty-actions">
                <button type="button" className="b-btn sm primary" onClick={() => action(() => suggest('请为下面这段文案制作旁白：'))}>
                  <BIcon name="waveform" size={14} className="xs" />
                  <span>开始配旁白</span>
                </button>
              </div>
            )}
          </section>
        )
      )}

      {tab === 'tracks' && (
        separations.length ? separations.map(row => (
          <Separation
            key={row.id}
            row={row}
            sourceLink={sourceLink}
            cancel={row.canCancel && row.status === 'running' ? () => action(async () => {
              await api({ op: 'cancel-separation', id: row.id })
              await refresh?.()
            }) : undefined}
          />
        )) : (
          <section className="vo-card vo-empty-card">
            <div className="vo-card-head">
              <span className="vo-empty-ico"><BIcon name="headphones" size={18} /></span>
              <h3>分轨试听</h3>
            </div>
            <p className="vo-muted">把音频或视频拖进对话，分离后可在这里分别试听和保存人声与伴奏轨。</p>
            {suggest && (
              <div className="vo-empty-actions">
                <button type="button" className="b-btn sm primary" onClick={() => action(() => suggest('请将我上传的素材分离为人声和伴奏。'))}>
                  <BIcon name="headphones" size={14} className="xs" />
                  <span>分离人声与伴奏</span>
                </button>
              </div>
            )}
          </section>
        )
      )}

      {tab === 'voices' && (
        <VoiceLibrary
          api={api}
          samples={samples}
          sourceLink={sourceLink}
          suggest={suggest && (text => action(() => suggest(text)))}
          onBack={closeLibrary}
        />
      )}
    </div>
  )
}
export default VoiceStage
