import React from 'react'
import { WorkbenchMark } from './header.jsx'

const paths = {
  download: 'M12 4v11m-5-5 5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  fullscreen: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  pin: 'M8 4h8l-1 6 3 3v1H6v-1l3-3zM12 14v6',
  chev: 'm9 6 6 6-6 6',
  check: 'm5 12.5 4.5 4.5 9.5-10',
  alert: 'M12 9v4M12 17h.01M10.3 4.3 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z',
}
export function ShellIcon({ name, size = 16 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
}

export function ResultTabs({ accent, label, link, onLink, linkLabel }) {
  return <div className="wb-result-tabs" role="tablist" aria-label="右侧 tab">
    <button type="button" role="tab" aria-selected="true" className="wb-result-tab"><WorkbenchMark accent={accent} />{label}<span className="wb-result-pin"><ShellIcon name="pin" size={11} /></span></button>
    {link && <a className="wb-result-tab" role="tab" aria-selected="false" href={link} onClick={event => { event.preventDefault(); onLink(link) }}><ShellIcon name="link" />{linkLabel}</a>}
  </div>
}

export function Welcome({ accent, name, title, description, suggestions, suggest, className = '' }) {
  return <section className={'wb-welcome '+className}>
    {name && <div><WorkbenchMark accent={accent} />{name}</div>}
    <h2>{title}</h2><p>{description}</p>
    <div className="wb-ideas">{suggestions.map(text => <button type="button" key={text} onClick={() => suggest(text)}>{text}</button>)}</div>
  </section>
}
