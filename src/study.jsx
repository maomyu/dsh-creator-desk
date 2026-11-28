/**
 * 拆解（插件规划/39c）：one sample from the radar, broken down in the desk.
 *
 * Right: the sample and its four-part breakdown.
 */
import React from 'react'
import { cx } from './production.jsx'

import { FORMS } from './flow.js'
const BASIS = { frames: '看过逐帧画面', transcript: '读过逐字稿', text: '只读了文案', title: '只有标题' }
const compact = (n) => (n == null ? '—' : n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)} 万` : n.toLocaleString('zh-CN'))

export function StudyBody({ study, dock, say }) {
  const s = study.sample || {}, b = study.breakdown
  return <div className="md-tabscroll"><div className="md-studyview folio-study">
        <article className="md-sample">
          <div className="md-h">
            <span className='folio-source-mark'>{FORMS[s.form] || (s.form === 'image' ? '图文' : '样本')}</span>
            {s.tags?.map((t) => <span key={t} className={cx('md-tag', t.startsWith('超常') && 'md-hot')}>{t}</span>)}
            <span className="md-grow" />
            {s.research?.title ? <span className="md-eyebrow">雷达 · {s.research.title}</span> : null}
          </div>
          <h2>{s.title || '（无标题）'}</h2>
          <p className="md-sample-by">{s.author}</p>
          {s.text && <p className="md-source-text">{s.text}</p>}
          <dl className="md-metrics">
            {[['赞', s.metrics?.likes], ['评论', s.metrics?.comments], ['收藏', s.metrics?.collects], ['分享', s.metrics?.shares]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="md-num">{compact(v)}</dd></div>)}
          </dl>
          {s.url && <a className="md-result-source" href={s.url} onClick={e => {
            e.preventDefault(); dock.link(s.url).then(ok => { if (!ok) say('暂时无法打开原帖。') }).catch(e => say(e.message))
          }}>查看原帖 ↗</a>}
        </article>
        <section className="md-four md-breakdown" aria-label="四段拆解"><div className="md-h"><b>拆解</b>{b && <small>{BASIS[b.basis]}</small>}</div>
          {[['3 秒钩子','hook'],['信息节奏','rhythm'],['证明方式','proof'],['结尾动作','ending']].map(([label,key]) =>
            <div key={key}><em>{label}</em><p>{b?.[key] || '待拆解'}</p></div>)}
          {b?.note && <p>{b.note}</p>}
        </section>
  </div></div>
}


