import { useMemo, useState, type ReactNode } from 'react'
import { Avatar } from '@heroui/react/avatar'
import { Button } from '@heroui/react/button'
import { Card } from '@heroui/react/card'
import { Checkbox } from '@heroui/react/checkbox'
import { Chip } from '@heroui/react/chip'
import { Label } from '@heroui/react/label'
import { ListBox } from '@heroui/react/list-box'
import { Meter } from '@heroui/react/meter'
import { Select } from '@heroui/react/select'
import { Table } from '@heroui/react/table'
import { Tabs } from '@heroui/react/tabs'
import { ToggleButton } from '@heroui/react/toggle-button'
import { ToggleButtonGroup } from '@heroui/react/toggle-button-group'
import { Tooltip } from '@heroui/react/tooltip'
import type { Selection } from '@heroui/react'
import type { Account, InboxActions, InboxState, InboxTab, Sample, Study, Topic, TopicFilter } from './types'
import { count, multiple, plainTitle, short } from './format'
import { IconArrowUpRight, IconKey, IconPen, IconRadar, IconRefresh, IconScissors, IconSpark, IconUsers } from './icons'

/* ══════════════════════════════════════════════════════════════════════
   选题箱（11-23 并进爆款雷达）
   ──────────────────────────────────────────────────────────────────────
   三块：选题 · 样本 · 对标。
   - 选题：自己记的、样本里挑的、拆过的。顶上回车直接记一张，不经过模型。
   - 样本：当前研究按热度排的样本，「第 N 条」就是这里的第 N 行；勾几条交给对话去拆、去出选题。
   - 对标：这个研究里出现过的账号。
   对话驱动：右边的按钮要么只改这一页（换块、筛选、勾选），要么把一句写好的话放进左边输入框，
   由用户按回车。右边不直接写数据，「记一个选题」除外（原话进箱子，本来就不经过模型）。
   ══════════════════════════════════════════════════════════════════════ */

export type InboxProps = { state: InboxState; actions: InboxActions; /** 放在别人页签底下：不带自己的页头 */ bare?: boolean }

const TOPIC_FILTERS: { key: TopicFilter; label: string }[] = [
  { key: 'todo', label: '待写' },
  { key: 'radar', label: '来自样本' },
  { key: 'idea', label: '灵感' },
  { key: 'breakdown', label: '拆解' },
]

const SOURCE_LABEL: Record<Topic['source'], string> = { radar: '来自样本', idea: '灵感', breakdown: '拆解' }

type SampleFilter = 'all' | 'hot' | 'small' | 'fresh'
const SAMPLE_FILTERS: { key: SampleFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'hot', label: '超常' },
  { key: 'small', label: '小号爆款' },
  { key: 'fresh', label: '还没拆' },
]

export default function Inbox({ state, actions }: InboxProps) {
  const [tab, setTab] = useState<InboxTab>(state.tab || 'topics')
  const all = state.topics.length
  const study = state.studies.find((s) => s.id === state.studyId) || null

  return (
    <div className="folio-inbox">
      <header><h1>选题箱</h1>{study && <p>研究 · {study.title}</p>}</header>
      <Tabs
        className="w-full"
        variant="secondary"
        selectedKey={tab}
        onSelectionChange={(key) => setTab(String(key) as InboxTab)}
      >
        <Tabs.ListContainer className="overflow-x-auto border-b hairline [scrollbar-width:none]">
          <Tabs.List aria-label="选题箱的三块">
            <Tabs.Tab id="topics">
              选题<Badge n={all} />
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="samples">
              样本<Badge n={state.samples.length} />
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="accounts">
              对标<Badge n={state.accounts.length} />
              <Tabs.Indicator />
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>

        <Tabs.Panel id="topics" className="pt-5">
          <TopicsPanel state={state} actions={actions} />
        </Tabs.Panel>
        <Tabs.Panel id="samples" className="pt-5">
          <SamplesPanel state={state} actions={actions} study={study} />
        </Tabs.Panel>
        <Tabs.Panel id="accounts" className="pt-5">
          <AccountsPanel state={state} actions={actions} study={study} />
        </Tabs.Panel>
      </Tabs>
    </div>
  )
}

function Badge({ n }: { n: number }) {
  return <span className="num ms-1.5 text-[11px] text-muted">{n}</span>
}

/* ── 选题 ─────────────────────────────────────────────────────────── */

function TopicsPanel({ state, actions }: InboxProps) {
  const [filter, setFilter] = useState<TopicFilter>('todo')
  const counts = useMemo(() => ({
    todo: state.topics.filter((t) => !t.written && !t.study).length,
    radar: state.topics.filter((t) => t.source === 'radar').length,
    idea: state.topics.filter((t) => t.source === 'idea').length,
    breakdown: state.topics.filter((t) => t.source === 'breakdown').length,
  }), [state.topics])
  const shown = state.topics.filter((t) => (filter === 'todo' ? !t.written && !t.study : t.source === filter))

  return (
    <div className="flex flex-col gap-4">
      <div className="folio-topic-tools">
      <Button size="sm" variant="secondary" onPress={() => actions.say('帮我把这个选题收进选题箱：')}>记一个选题</Button>
      <ToggleButtonGroup
        aria-label="按来处看"
        selectionMode="single"
        disallowEmptySelection
        size="sm"
        selectedKeys={new Set([filter])}
        onSelectionChange={(keys) => {
          const next = [...keys][0]
          if (next) setFilter(String(next) as TopicFilter)
        }}
      >
        {TOPIC_FILTERS.map((f, i) => (
          <ToggleButton key={f.key} id={f.key}>
            {i > 0 && <ToggleButtonGroup.Separator />}
            {f.label}
            <span className="num ms-1 text-[11px] opacity-60">{counts[f.key]}</span>
          </ToggleButton>
        ))}
      </ToggleButtonGroup></div>

      {state.error ? (
        <Empty title="选题箱没读出来" text={state.error} />
      ) : shown.length === 0 ? (
        <Empty
          title={filter === 'todo' ? '还没有待写的选题' : `「${TOPIC_FILTERS.find((f) => f.key === filter)?.label}」里还空着`}
          text="在对话里记下选题，或从样本中勾选几条出选题。"
        />
      ) : (
        <ul className="folio-idea-list">
          {shown.map((topic) => (
            <li key={topic.id}>
              <TopicCard topic={topic} actions={actions} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function TopicCard({ topic, actions }: { topic: Topic; actions: InboxActions }) {
  const Icon = topic.source === 'radar' ? IconRadar : topic.source === 'breakdown' ? IconScissors : IconSpark
  return (
    <Card className="folio-idea">
      <Card.Header className="gap-2">
        <div className="flex items-center gap-2">
          <Chip size="sm" variant="soft" color={topic.source === 'idea' ? 'accent' : 'default'}>
            <Icon width={12} height={12} />
            <Chip.Label>{SOURCE_LABEL[topic.source]}</Chip.Label>
          </Chip>
          {topic.written && <Chip size="sm" variant="soft" color="success">已动笔</Chip>}
          {topic.at && <span className="eyebrow ms-auto">{topic.at}</span>}
        </div>
        <button
          type="button"
          className="serif text-start text-[17px] leading-[1.45] text-foreground outline-none hover:text-accent focus-visible:text-accent"
          onClick={() => actions.say(`「${topic.title}」`)}
          title="填入对话"
        >
          {topic.title}
        </button>
        {topic.note && <Card.Description className="text-[13px] leading-[1.7]">{topic.note}</Card.Description>}
      </Card.Header>

      {topic.samples?.length ? (
        <Card.Content className="gap-1">
          {topic.samples.map((s) => (
            <p key={s.rank} className="eyebrow truncate">
              依据 · {short(plainTitle(s.title), 22)}{s.stat ? ` · ${s.stat}` : ''}
            </p>
          ))}
        </Card.Content>
      ) : null}

      <Card.Footer className="mt-auto gap-2 pt-1">
        {topic.study ? (
          <Button size="sm" variant="secondary" onPress={() => actions.write(topic)}>
            打开拆解
          </Button>
        ) : (
          <>
            {!topic.broken && topic.source !== 'idea' && (
              <Button size="sm" variant="ghost" onPress={() => actions.say(`先拆一下「${short(topic.title, 24)}」依据的那条`)}>
                <IconScissors width={14} height={14} />
                先拆解
              </Button>
            )}
            <Button size="sm" className="ms-auto" onPress={() => actions.write(topic)}>
              <IconPen width={14} height={14} />
              {topic.written ? '接着写' : '写这篇'}
            </Button>
          </>
        )}
      </Card.Footer>
    </Card>
  )
}

/* ── 样本 ─────────────────────────────────────────────────────────── */

function SamplesPanel({ state, actions, study }: InboxProps & { study: Study | null }) {
  const [filter, setFilter] = useState<SampleFilter>('all')
  const [selected, setSelected] = useState<Selection>(new Set())

  if (!state.studies.length) {
    return (
      <Empty
        icon={<IconRadar width={20} height={20} />}
        title="还没有研究"
        text="在左边说一个赛道，它会按买家会搜的话去取几批样本，按热度排好放在这里。"
        action={
          <Button size="sm" onPress={() => actions.say('帮我找「」这个赛道最近的爆款样本')}>
            填进对话
          </Button>
        }
      />
    )
  }

  const rows = state.samples.filter((s) =>
    filter === 'hot' ? s.tags.includes('超常') : filter === 'small' ? s.tags.includes('小号爆款') : filter === 'fresh' ? !s.broken : true,
  )
  const picked = selected === 'all' ? rows : state.samples.filter((s) => (selected as Set<string | number>).has(s.id))
  const ranks = picked.map((s) => s.rank).sort((a, b) => a - b)

  return (
    <div className="flex flex-col gap-4">
      {state.configured === false && (
        <Card variant="secondary" className="flex-row items-center gap-3 p-3.5">
          <IconKey width={16} height={16} className="shrink-0 text-warning" />
          <p className="min-w-0 flex-1 text-[13px] text-foreground">还没配平台数据接口，取不了新样本；已有的照常能看。</p>
          {actions.keys && <Button size="sm" variant="secondary" onPress={actions.keys}>去配接口</Button>}
        </Card>
      )}

      <ResearchBar state={state} actions={actions} study={study} />

      <div className="flex flex-wrap items-center gap-3">
        <ToggleButtonGroup
          aria-label="筛样本"
          selectionMode="single"
          disallowEmptySelection
          size="sm"
          selectedKeys={new Set([filter])}
          onSelectionChange={(keys) => {
            const next = [...keys][0]
            if (next) { setFilter(String(next) as SampleFilter); setSelected(new Set()) }
          }}
        >
          {SAMPLE_FILTERS.map((f, i) => (
            <ToggleButton key={f.key} id={f.key}>
              {i > 0 && <ToggleButtonGroup.Separator />}
              {f.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <span className="eyebrow ms-auto">按热度排 · 倍数＝点赞 ÷ 同批中位数</span>
      </div>

      {rows.length === 0 ? (
        <Empty title="这一栏没有样本" text="换个筛选看看，或者让对话再取一批。" />
      ) : (
        <Table>
          <Table.ScrollContainer>
            <Table.Content
              aria-label={`研究「${study?.title || ''}」的样本`}
              className="folio-samples min-w-[760px]"
              selectionMode="multiple"
              selectedKeys={selected}
              onSelectionChange={setSelected}
            >
              <Table.Header>
                <Table.Column className="w-10 pe-0">
                  <SelectBox label="全选" />
                </Table.Column>
                <Table.Column className="w-10">#</Table.Column>
                <Table.Column isRowHeader>标题</Table.Column>
                <Table.Column>账号</Table.Column><Table.Column>形式</Table.Column><Table.Column>粉丝</Table.Column>
                <Table.Column className="w-24 text-end">点赞</Table.Column>
                <Table.Column className="w-16 text-end">倍数</Table.Column>
                <Table.Column className="w-40">热度</Table.Column>
                <Table.Column className="w-10"><span className="sr-only">原帖</span></Table.Column>
              </Table.Header>
              <Table.Body>
                {rows.map((s) => (
                  <Table.Row key={s.id} id={s.id}>
                    <Table.Cell className="pe-0">
                      <SelectBox label={`选第 ${s.rank} 条`} secondary />
                    </Table.Cell>
                    <Table.Cell><span className="num text-[12px] text-muted">{String(s.rank).padStart(2, '0')}</span></Table.Cell>
                    <Table.Cell>
                      <p className="line-clamp-2 text-[13.5px] leading-[1.55] text-foreground">{plainTitle(s.title)}</p>
                      {s.day && <p className="eyebrow mt-1">{s.day}</p>}
                    </Table.Cell>
                    <Table.Cell>{s.account}</Table.Cell>
                    <Table.Cell>{s.form === 'video' ? '视频' : s.form === 'image' || s.form === 'note' ? '图文' : s.form === 'article' ? '长文' : '—'}</Table.Cell>
                    <Table.Cell className="num">{count(s.followers)}</Table.Cell>
                    <Table.Cell className="text-end"><span className="num whitespace-nowrap text-[13px]">{count(s.likes)}</span></Table.Cell>
                    <Table.Cell className="text-end">
                      <span className={`num whitespace-nowrap text-[13px] ${s.multiple != null && s.multiple >= 3 ? 'text-accent' : 'text-muted'}`}>{multiple(s.multiple)}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex flex-nowrap gap-1 whitespace-nowrap">
                        {s.broken && <Chip size="sm" variant="soft" color="success">已拆</Chip>}
                        {s.tags.slice(0, 2).map((t) => (
                          <Chip key={t} size="sm" variant="soft" color={t === '超常' ? 'accent' : t === '小号爆款' ? 'warning' : 'default'}>{t}</Chip>
                        ))}
                      </div>
                    </Table.Cell>
                    <Table.Cell>
                      {s.url && (
                        <Tooltip delay={300}>
                          <Button isIconOnly size="sm" variant="ghost" aria-label="打开原帖" onPress={() => actions.open(s.url!)}>
                            <IconArrowUpRight width={14} height={14} />
                          </Button>
                          <Tooltip.Content><p>打开原帖</p></Tooltip.Content>
                        </Tooltip>
                      )}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Content>
          </Table.ScrollContainer>
        </Table>
      )}

      {picked.length > 0 && (
        <div className="folio-selection sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-xl border hairline bg-surface px-3.5 py-2.5 shadow-[var(--overlay-shadow)]">
          <span className="text-[13px] text-foreground">已选 <span className="num">{picked.length}</span> 条</span>
          <span className="eyebrow">第 {ranks.slice(0, 6).join('、')}{ranks.length > 6 ? '…' : ''} 条</span>
          <Button size="sm" variant="ghost" className="ms-auto" onPress={() => setSelected(new Set())}>清空</Button>
          {picked.length === 1 && (
            <Button size="sm" variant="secondary" onPress={() => actions.say(`拆第 ${picked[0].rank} 条（${short(plainTitle(picked[0].title), 18)}）`)}>
              <IconScissors width={14} height={14} />
              拆这条
            </Button>
          )}
          <Button size="sm" onPress={() => actions.say(`用第 ${ranks.join('、')} 条出 ${Math.min(3, Math.max(1, picked.length))} 个选题`)}>
            <IconSpark width={14} height={14} />
            带 {picked.length} 条出选题
          </Button>
        </div>
      )}
    </div>
  )
}

function SelectBox({ label, secondary }: { label: string; secondary?: boolean }) {
  return (
    <Checkbox aria-label={label} slot="selection" variant={secondary ? 'secondary' : undefined}>
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
      </Checkbox.Content>
    </Checkbox>
  )
}

function ResearchBar({ state, actions, study }: InboxProps & { study: Study | null }) {
  if (!study) return null
  const left = Math.max(0, study.budget - study.used)
  const keyword = state.keywords[0] || study.title
  return (
    <Card variant="secondary" className="gap-3 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Select
          className="min-w-[200px] max-w-[280px] flex-1"
          variant="secondary"
          selectedKey={study.id}
          onSelectionChange={(key) => key && actions.study(String(key))}
          aria-label="换一个研究"
        >
          <Label className="eyebrow">研究</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {state.studies.map((s) => (
                <ListBox.Item key={s.id} id={s.id} textValue={s.title}>
                  <span className="min-w-0 flex-1 truncate">{s.title}</span>
                  <span className="num text-[11px] text-muted">{s.samples} 条</span>
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>

        <Meter className="min-w-[180px] flex-1" value={study.used} maxValue={Math.max(1, study.budget)} color={left === 0 ? 'danger' : left <= 3 ? 'warning' : 'accent'} size="sm">
          <Label className="eyebrow">额度</Label>
          <span className="num ms-auto text-[12px] text-muted">已用 {study.used} / {study.budget} 次</span>
          <Meter.Track>
            <Meter.Fill />
          </Meter.Track>
        </Meter>
      </div>

      {state.keywords.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="eyebrow me-1">搜过</span>
          {state.keywords.slice(0, 6).map((k) => (
            <Chip key={k} size="sm" variant="tertiary">{k}</Chip>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {state.collect && (
          <p className="eyebrow min-w-0 flex-1 truncate">
            上一批 · {state.collect.at} · 「{state.collect.keyword}」· {state.collect.count} 条
            {state.collect.abnormal ? ` · 超常 ${state.collect.abnormal}` : ''}{state.collect.small ? ` · 小号爆款 ${state.collect.small}` : ''}
            {state.collect.cached ? ' · 复用，没扣额度' : ''}
          </p>
        )}
        <div className="ms-auto flex gap-2">
          {left <= 3 && (
            <Button size="sm" variant="ghost" onPress={() => actions.say(`把研究「${study.title}」的额度提高到 ${study.budget + 20} 次`)}>
              提高额度
            </Button>
          )}
          <Button size="sm" variant="secondary" isDisabled={state.configured === false} onPress={() => actions.say(`围绕「${keyword}」再取一批样本，换两个买家会搜的说法`)}>
            <IconRefresh width={14} height={14} />
            再取一批
          </Button>
        </div>
      </div>
    </Card>
  )
}

/* ── 对标 ─────────────────────────────────────────────────────────── */

function AccountsPanel({ state, actions, study }: InboxProps & { study: Study | null }) {
  return (
    <div className="flex flex-col gap-4">
      <Button size="sm" variant="secondary" className="self-start" onPress={() => actions.say(`把这个账号加进${study ? `研究「${study.title}」的` : ''}对标账号：`)}>加一个对标账号</Button>
      {state.accounts.length === 0 ? (
        <Empty
          icon={<IconUsers width={20} height={20} />}
          title={study ? `研究「${study.title}」还没有对标账号` : '还没有对标账号'}
          text="让对话从样本里挑几个常出爆款的账号，写清楚为什么值得对标。"
          action={
            <Button size="sm" onPress={() => actions.say(study ? `从研究「${study.title}」的样本里找 5 个对标账号，说清楚为什么值得对标` : '帮我找 5 个对标账号')}>
              填进对话
            </Button>
          }
        />
      ) : (
        <ul className="folio-account-list">
          {state.accounts.map((a) => (
            <li key={a.id}>
              <AccountCard account={a} actions={actions} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function AccountCard({ account, actions }: { account: Account; actions: InboxActions }) {
  return (
    <Card className="h-full flex-row items-start gap-3 p-4">
      <Avatar size="sm" className="shrink-0">
        <Avatar.Fallback>{Array.from(account.name)[0] || '?'}</Avatar.Fallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="serif truncate text-[15.5px] text-foreground">{account.name}</p>

        </div>
        <p className="eyebrow mt-1">
          粉丝 {count(account.followers)} · 样本 {account.samples} 条{account.hits ? ` · 超常 ${account.hits}` : ''}
        </p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="secondary" onPress={() => actions.say(`看看「${account.name}」最近哪几条爆了，为什么`)}>
            看它的爆款
          </Button>
        </div>
      </div>
    </Card>
  )
}

/* ── 空状态 ───────────────────────────────────────────────────────── */

function Empty({ title, text, icon, action }: { title: string; text: string; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed hairline px-5 py-6">
      {icon && <span className="text-muted">{icon}</span>}
      <p className="serif text-[16px] text-foreground">{title}</p>
      <p className="max-w-[46ch] text-[13px] leading-[1.7] text-muted">{text}</p>
      {action && <div className="mt-1">{action}</div>}
    </div>
  )
}

