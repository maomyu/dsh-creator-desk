/**
 * 对话里的小图标：flow.jsx / study.jsx 的卡片共用这一套。
 * 旧版右侧成稿页（Production 那一条链路）已经由舞台画布接替，这里只留下还在用的件。
 */
import React from 'react'

export const cx = (...p) => p.filter(Boolean).join(' ')
export const Svg = ({ size = 16, children, ...rest }) => <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{children}</svg>
export const IconCheck = (p) => <Svg {...p} strokeWidth="2.2"><path d="m5 10.4 3.3 3.2 6.7-7.1" /></Svg>
export const IconImage = (p) => <Svg {...p}><rect x="3" y="4" width="14" height="12" rx="2" /><circle cx="7.5" cy="8.5" r="1.4" /><path d="m3.5 14 4-3.5 3 2.5 2.5-2 3.5 3" /></Svg>
export const IconSpark = (p) => <Svg {...p}><path d="M10 3.2c.4 3.6 2.2 5.4 5.8 5.8-3.6.4-5.4 2.2-5.8 5.8-.4-3.6-2.2-5.4-5.8-5.8 3.6-.4 5.4-2.2 5.8-5.8Z" /></Svg>
export const IconUp = (p) => <Svg {...p}><path d="M10 14V4.5M6 8.5l4-4 4 4M4 15.5h12" /></Svg>
export const IconFilm = (p) => <Svg {...p}><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M3 8h14M3 12h14M7 4v12M13 4v12" /></Svg>
export const IconMic = (p) => <Svg {...p}><rect x="7.5" y="3" width="5" height="9" rx="2.5" /><path d="M5 9.5a5 5 0 0 0 10 0M10 14.5V17" /></Svg>
export const IconSend = (p) => <Svg {...p}><path d="M16.5 3.5 3.5 9l5 2 2 5z" /><path d="m8.5 11 3-3" /></Svg>
export const IconFolder = (p) => <Svg {...p}><path d="M3.5 6.2A1.7 1.7 0 0 1 5.2 4.5h3l1.6 1.8h5a1.7 1.7 0 0 1 1.7 1.7v6.8a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7z" /></Svg>
export const IconCopy = (p) => <Svg {...p}><rect x="7" y="7" width="9" height="9" rx="2" /><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" /></Svg>
export const IconHeart = (p) => <Svg {...p}><path d="M10 16s-6-3.6-6-8a3.4 3.4 0 0 1 6-2.2A3.4 3.4 0 0 1 16 8c0 4.4-6 8-6 8Z" /></Svg>
export const IconStar = (p) => <Svg {...p}><path d="m10 3.5 2 4.2 4.5.6-3.3 3.1.8 4.5-4-2.2-4 2.2.8-4.5-3.3-3.1 4.5-.6z" /></Svg>
export const IconChat = (p) => <Svg {...p}><path d="M4 5.5A2 2 0 0 1 6 3.5h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-3.5 3v-3H6a2 2 0 0 1-2-2z" /></Svg>
export const IconShare = (p) => <Svg {...p}><path d="M11 4.5 16 9l-5 4.5V11c-4 0-6 1.5-7 4 0-5 2.5-7.5 7-7.5z" /></Svg>
