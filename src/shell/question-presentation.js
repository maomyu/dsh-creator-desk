import { watchPresence, watchSections } from './dom-changes.js'
// Stable attributes from DSH 0.2.2-rc.3. Keep the native answer action and the native text editor.
// The host's submit key says 提交; accept the other wordings a host update might use, because a mismatch
// leaves the user with no way to continue (2026-11-21: the footer was hidden for single-question cards).
const SUBMIT_TEXT = /(提交|确定|确认|发送|回答|Submit|Confirm|Send|Answer)/iu

export function isSubmitControl(control) {
  return SUBMIT_TEXT.test(String(control?.text || '').trim()) && !control?.label
}

export function quoteBadges(header) {
  const parts = String(header || '').match(/^价格[：:]\s*([^｜]+?)(?:\s*｜\s*用时[：:]\s*(.+))?$/u)
  return parts ? [parts[1], parts[2]].filter(Boolean).map(part => part.trim()) : []
}

function singleQuestion(section) {
  const group = section.querySelector('[role="radiogroup"]')
  const navigation = section.querySelectorAll('footer button[aria-label]')
  return group && group.querySelectorAll('[data-option-row] [role="radio"]').length >= 2 &&
    navigation.length === 2 && Array.from(navigation).every(button => button.disabled)
}

/* 宿主（0.2.2-rc.3 的 dsh-client-ui-user-questions）点选项只写选中状态，提交仍靠 footer 的「提交」。
   单题卡的 footer 被藏起来了，所以点完选项必须替用户点一次提交；找不到可点的提交键就露出 footer。 */
export function submitControlForPick(state) {
  if (!state?.single || !state?.checked) return null
  const submit = (state.buttons || []).find(isSubmitControl)
  return submit && !submit.disabled ? submit : null
}

function footerButtons(section) {
  return [...section.querySelectorAll('footer button')].map(button => ({
    button, text: button.textContent, label: button.getAttribute('aria-label'), disabled: Boolean(button.disabled),
  }))
}

function submitPicked(section, option) {
  const target = submitControlForPick({
    single: Boolean(singleQuestion(section)),
    checked: option.getAttribute('aria-checked') === 'true',
    buttons: footerButtons(section),
  })
  if (!target) return false
  target.button.click()
  return true
}

export function styleWorkbenchQuestions(frame) {
  if (!frame) return
  const selector = '[data-question-key] > section'
  const refresh = section => {
    section.toggleAttribute('data-wb-question-single', Boolean(singleQuestion(section)))
    const title = section.querySelector(':scope > header > div:first-child')
    const label = title?.textContent
    const badges = quoteBadges(label)
    let pricing = section.querySelector(':scope > [data-wb-question-prices]')
    if (pricing?.dataset.wbQuestionPrices === label) return
    pricing?.remove()
    section.toggleAttribute('data-wb-question-priced', Boolean(badges.length))
    if (!badges.length) return
    pricing = document.createElement('div')
    pricing.dataset.wbQuestionPrices = label
    for (const badge of badges) {
      const part = document.createElement('span')
      part.textContent = badge
      pricing.append(part)
    }
    section.prepend(pricing)
  }
  const stop = watchSections(frame, selector, refresh, ['disabled','aria-label'])
  const choose = event => {
    if (!event.isTrusted) return
    const option = event.target.closest?.('[data-option-row] [role="radio"]')
    const section = option?.closest(selector)
    if (!section) return
    // React 在同一次点击里写入选中状态，下一帧才把「提交」从 disabled 放开。
    const attempt = tries => {
      if (!section.isConnected) return
      if (submitPicked(section, option)) return
      if (tries > 0) { requestAnimationFrame(() => attempt(tries - 1)); return }
      // 自动提交不可用（宿主改了 footer）：露出原生 footer，让用户自己点提交。
      section.setAttribute('data-wb-question-fallback', '')
    }
    requestAnimationFrame(() => attempt(2))
  }
  frame.addEventListener('click', choose, true)
  return () => {
    stop()
    frame.removeEventListener('click', choose, true)
    for (const section of frame.querySelectorAll(selector)) {
      section.removeAttribute('data-wb-question-single')
      section.removeAttribute('data-wb-question-priced')
      section.removeAttribute('data-wb-question-fallback')
      section.querySelector(':scope > [data-wb-question-prices]')?.remove()
    }
  }
}


/* The prototype's chat inset is 26px inside the column; the native scroller uses 32px plus a
   scrollbar gutter, which pushes the workbench cards into a scroll clip. Fit only our own shell. */
export function fitWorkbenchChat(frame) {
  if (!frame) return
  const selector = '[data-slot="conversation.chat.flow"]'
  let flow, padded, rafId = 0
  const fit = () => {
    rafId = 0
    if (!flow?.isConnected) return
    // Phase 1: batch all layout/style reads before any DOM mutation to avoid Read->Write thrashing.
    const scrollTargets = []
    let padTarget = null
    for (let node = flow; node && node !== frame; node = node.parentElement) {
      const needsScroll = !node.hasAttribute('data-wb-chat-scroll') || node.style.scrollbarWidth !== 'none'
      if (needsScroll && (node.scrollHeight > node.clientHeight + 2 || node.scrollWidth > node.clientWidth + 2)) {
        scrollTargets.push(node)
      }
      if (!padded && !padTarget && node !== flow) {
        const style = getComputedStyle(node)
        if (parseFloat(style.paddingLeft) >= 24 && parseFloat(style.paddingRight) >= 24) {
          padTarget = node
        }
      }
    }
    // Phase 2: apply DOM writes only where state actually changes.
    for (const node of scrollTargets) {
      if (!node.hasAttribute('data-wb-chat-scroll')) node.setAttribute('data-wb-chat-scroll', '')
      if (node.style.scrollbarWidth !== 'none') node.style.scrollbarWidth = 'none'
    }
    if (padTarget) {
      padded = padTarget
      if (!padTarget.hasAttribute('data-wb-chat-scroll')) padTarget.setAttribute('data-wb-chat-scroll', '')
      padTarget.style.paddingLeft = padTarget.style.paddingRight = '13px'
      padTarget.style.scrollbarWidth = 'none'
    }
  }
  const schedule = () => {
    if (rafId) return
    rafId = requestAnimationFrame(fit)
  }
  const size = new ResizeObserver(schedule)
  const bind = () => {
    const next = frame.querySelector(selector) || frame.querySelector('[data-chat-flow-kind]')
    if (next === flow) return
    size.disconnect()
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0 }
    flow = next
    padded = null
    if (!flow) return
    size.observe(frame)
    size.observe(flow)
    schedule()
  }
  const stop = watchPresence(frame, selector + ',[data-chat-flow-kind]', bind)
  return () => { stop(); size.disconnect(); if (rafId) cancelAnimationFrame(rafId) }
}
