// 共享层：按 callId 把 ask_user_question 的调用和结果一对一配对。
import { optionMedia } from './pick-media.js'
export function pairAskAnswers(calls, results) {
  const cards = []
  for (const [callId, questions] of calls) {
    const answers = results.get(callId)
    if (!answers || !questions.length) continue
    const question = questions[0]
    const picked = answers.find(item => item && item.id === question.id) || answers[0]
    const selected = Array.isArray(picked?.selected) ? picked.selected[0] : picked?.selected
    if (!selected) continue
    const option = (question.options || []).find(item => item?.label === String(selected))
    const thumb = optionMedia(option?.description).media.find(item => item.kind === 'image')?.path || ''
    cards.push({ callId, question: question.question || '', header: question.header || '', description: question.detail || question.description || '', answer: String(selected), ...(thumb && { thumb }) })
  }
  return cards
}
