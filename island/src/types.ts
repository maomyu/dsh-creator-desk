/** 选题箱（并进了爆款雷达）这一页要的全部数据。宿主那边由 src/radar/inbox-state.js 拼出来。 */

export type InboxTab = 'topics' | 'samples' | 'accounts'
export type TopicSource = 'radar' | 'idea' | 'breakdown'
export type TopicFilter = 'todo' | TopicSource

export type Topic = {
  id: string
  title: string
  note?: string
  source: TopicSource
  /** 依据的样本：标题和当时的赞 */
  samples?: { rank: number; title: string; stat?: string }[]
  at?: string
  written?: boolean
  broken?: boolean
  /** 这一张是拆解本身 */
  study?: boolean
}

export type Study = {
  id: string
  title: string
  used: number
  budget: number
  samples: number
  accounts: number
  platforms: string[]
  updatedAt?: string
}

export type Sample = {
  id: string
  /** 按热度排的第几条（对话里说「第 N 条」就是它） */
  rank: number
  title: string
  account: string
  form?: string
  followers?: number | null
  platform: string
  likes?: number | null
  collects?: number | null
  /** 点赞是同一批中位数的几倍；样本不够一批时为 null */
  multiple?: number | null
  tags: string[]
  day: string
  url?: string
  broken?: boolean
  keyword?: string
}

export type Account = {
  id: string
  name: string
  platform: string
  followers?: number | null
  samples: number
  hits: number
  following?: boolean
}

export type Collect = {
  at: string
  platform: string
  keyword: string
  count: number
  abnormal: number
  small: number
  cached?: boolean
}

export type InboxState = {
  tab?: InboxTab
  topics: Topic[]
  studies: Study[]
  studyId?: string
  samples: Sample[]
  accounts: Account[]
  /** 这个研究用过的关键词（新的在前） */
  keywords: string[]
  collect?: Collect | null
  /** 有没有配平台数据接口（TikHub） */
  configured?: boolean
  error?: string
}

export type InboxActions = {
  /** 把一句话放进左边输入框，用户按回车才发 */
  say: (text: string) => void
  /** 回车记一个选题：不经过模型，原话进箱子 */
  capture: (text: string) => Promise<boolean> | boolean
  /** 写这篇（开稿） */
  write: (topic: Topic) => void
  /** 换一个研究看 */
  study: (id: string) => void
  /** 打开原帖（右侧浏览器 tab） */
  open: (url: string) => void
  /** 打开「接口与密钥」 */
  keys?: () => void
}
