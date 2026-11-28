// 多个插件共享，原样复制。
// 5a 第 6 项：看图选。DSH 原生提问卡的选项只有 label / description 两段纯文本（探针：verification/…/5a/探针-提问卡选项字段.log），
// 不能带图。技能把候选图、试听片段的本机路径写进 description（例如「照原片构图 · 图：/x/1.jpg」「试听：/x/a.mp3」），
// 工作台在原生卡上方画一排带缩略图 / 试听的选项；点一张等于点原生选项再提交。原生的文字输入照常可用。

import { watchSections } from './dom-changes.js'
import { isSubmitControl } from './question-presentation.js'

const MEDIA = /(?:(?:图|画面|预览|封面|试听|听)\s*[：:]\s*)?((?:https?:\/\/|\/)[^\s「」，。；、]+?\.(png|jpe?g|webp|gif|mp3|wav|m4a|aac|ogg|flac|mp4|mov|webm))(?=$|[\s「」，。；、·|｜)）])/giu
const KIND = { png:'image', jpg:'image', jpeg:'image', webp:'image', gif:'image', mp3:'audio', wav:'audio', m4a:'audio', aac:'audio', ogg:'audio', flac:'audio', mp4:'video', mov:'video', webm:'video' }

/** 选项说明里的候选媒体（最多一张图 / 一段声音 / 一段视频）和去掉路径后的说明文字。 */
export function optionMedia(description) {
  const text = String(description || '')
  const media = []
  const rest = text.replace(MEDIA, (_all, path, ext) => {
    const kind = KIND[ext.toLowerCase()]
    if (kind && !media.some(item => item.kind === kind)) media.push({ kind, path })
    return ''
  }).replace(/\s*[·|｜]\s*(?=$|[·|｜])/gu, '').replace(/^[\s·|｜]+|[\s·|｜]+$/gu, '').replace(/\s{2,}/gu, ' ')
  return { media, text: rest }
}

export function mediaUrl(path, base = typeof document === 'undefined' ? '' : document.baseURI) {
  if (/^https?:\/\//iu.test(path)) return path
  if (!path.startsWith('/') || path.startsWith('//')) return ''
  try { return new URL('api/file?path=' + encodeURIComponent(path), base).href } catch { return '' }
}

const isSubmit = button => isSubmitControl({ text: button?.textContent, label: button?.getAttribute('aria-label') })

function card(option, onPick) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'wb-pick-card'
  button.dataset.wbPickOption = option.label
  const image = option.media.find(item => item.kind === 'image')
  const audio = option.media.find(item => item.kind === 'audio')
  const video = option.media.find(item => item.kind === 'video')
  const frame = document.createElement('span')
  frame.className = 'wb-pick-frame'
  if (image) {
    const img = document.createElement('img')
    img.alt = ''
    img.loading = 'lazy'
    img.src = mediaUrl(image.path)
    frame.append(img)
  } else if (video) {
    const clip = document.createElement('video')
    clip.muted = true
    clip.playsInline = true
    clip.preload = 'metadata'
    clip.src = mediaUrl(video.path)
    frame.append(clip)
  } else frame.dataset.wbPickEmpty = ''
  button.append(frame)
  const name = document.createElement('b')
  name.textContent = option.label
  button.append(name)
  if (option.text) {
    const small = document.createElement('small')
    small.textContent = option.text
    button.append(small)
  }
  button.addEventListener('click', () => onPick(option.label))
  const wrap = document.createElement('div')
  wrap.className = 'wb-pick-item'
  wrap.append(button)
  if (audio) {
    const play = document.createElement('button')
    play.type = 'button'
    play.className = 'wb-pick-listen'
    play.setAttribute('aria-label', '试听 ' + option.label)
    play.textContent = '▶ 试听'
    let sound = null
    play.addEventListener('click', event => {
      event.stopPropagation()
      if (!sound) { sound = new Audio(mediaUrl(audio.path)); sound.addEventListener('ended', () => { play.textContent = '▶ 试听'; play.removeAttribute('aria-pressed') }) }
      for (const other of wrap.closest('.wb-pick')?.querySelectorAll('.wb-pick-listen[aria-pressed]') || []) if (other !== play) other.click()
      if (sound.paused) { void sound.play().catch(() => {}); play.textContent = '■ 停'; play.setAttribute('aria-pressed', 'true') }
      else { sound.pause(); sound.currentTime = 0; play.textContent = '▶ 试听'; play.removeAttribute('aria-pressed') }
    })
    wrap.append(play)
  }
  return wrap
}

/** 读原生卡：每个选项的 label、说明和候选媒体。只用稳定属性。 */
export function readOptions(section) {
  return [...section.querySelectorAll('[data-option-row]')].map(row => {
    const radio = row.querySelector('[role="radio"],[role="checkbox"]')
    const label = radio?.getAttribute('aria-label') || row.querySelector('[data-option-line]')?.textContent?.trim() || ''
    const { media, text } = optionMedia(row.querySelector('[data-option-description]')?.textContent || '')
    return { label, text, media, radio }
  }).filter(option => option.label)
}

/** 在工作台根元素内，给带候选媒体的原生提问卡加看图选面板。返回撤销函数。 */
export function watchMediaQuestions(root) {
  if (!root) return () => {}
  const paint = section => {
    const options = readOptions(section)
    const visual = options.filter(option => option.media.length)
    const key = options.map(option => option.label + '|' + option.media.map(item => item.path).join()).join('\n')
    let panel = section.querySelector(':scope .wb-pick')
    if (panel?.dataset.wbPickKey === key) return
    panel?.remove()
    section.toggleAttribute('data-wb-pick-on', visual.length > 0)
    if (!visual.length) return
    panel = document.createElement('div')
    panel.className = 'wb-pick'
    panel.dataset.wbPickKey = key
    panel.setAttribute('role', 'group')
    panel.setAttribute('aria-label', '看图选')
    const pick = label => {
      const fresh = readOptions(section).find(option => option.label === label)
      if (!fresh?.radio) return
      if (fresh.radio.getAttribute('aria-checked') !== 'true') fresh.radio.click()
      panel.dataset.wbPicked = label
      for (const item of panel.querySelectorAll('.wb-pick-card')) item.toggleAttribute('data-wb-picked', item.dataset.wbPickOption === label)
      // 单选一题：点了就提交（等于点原生「提交」）；多题或多选只选中，用户自己点提交。
      queueMicrotask(() => {
        const submit = [...section.querySelectorAll('footer button')].find(isSubmit)
        const single = section.querySelectorAll('[role="radiogroup"]').length === 1 && fresh.radio.getAttribute('role') === 'radio'
        if (single && submit && !submit.disabled) submit.click()
      })
    }
    for (const option of options) panel.append(card(option, pick))
    const group = section.querySelector('[role="radiogroup"],[role="group"]')
    const host = group?.parentElement || section
    host.insertBefore(panel, group || null)
  }
  const stop = watchSections(root, '[data-question-key] > section', paint, ['aria-checked', 'aria-label'])
  return () => {
    stop()
    for (const panel of root.querySelectorAll('.wb-pick')) panel.remove()
    for (const section of root.querySelectorAll('[data-wb-pick-on]')) section.removeAttribute('data-wb-pick-on')
  }
}
