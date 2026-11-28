/** Read DSH's persisted question events when polling a suspended native project. */
export function pendingQuestions(events) {
  const active=new Map()
  for(const {type,data} of events){
    if(type==='tool/call' && data.name==='ask_user_question'){
      try{const {questions}=JSON.parse(data.arguments);if(questions?.length)active.set(data.callId,{questions,callId:data.callId})}catch{}
    }
    if(type==='tool/result' && active.has(data.message?.toolCallId)){
      const id=data.message.toolCallId
      const continued=data.message.content?.some(part=>{try{return JSON.parse(part.text).pending===true}catch{return false}})
      if(!continued)active.delete(id)
    }
    if(type==='user/message'&&data.source?.kind==='user-question-reply')active.delete(data.source.callId)
  }
  return [...active.values()]
}
