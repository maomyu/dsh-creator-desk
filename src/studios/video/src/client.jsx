import { registerRelatedStudio, relatedConversation } from '../../related-navigation.js'
import { observeFrameSession, watchStudioResult } from '../../result-watch.js'
import { resultTarget, revealResult } from '../../ResultTabs.jsx'
import { DeskTable } from '../../../tabletop/DeskTable.jsx'
import React,{useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {createPortal} from 'react-dom'
import {SERVICE} from './typert.js'
import {WorkbenchComposer} from './shell/composer.jsx'
import {watchNotices} from './shell/notifications.js'
import {WorkbenchReceipt,watchWorkbenchReceipts,watchWorkbenchAnswers,watchWorkbenchAgentLabels,SHOW_RECEIPT} from './shell/receipt.jsx'
import {createDock} from './dock.js'
import {installSidebarMask} from '../../../sidebar-mask.js'
import {putInComposer} from './native-input.js'
import {studioSessionOwnership} from '../../session-ownership.js'
import {VideoResult} from './video-result.jsx'
import {VideoShotReview} from './video-shot-review.jsx'
import reviewCss from './video-shot-review.css'
import theme from './shell/theme.css'
import ask from './shell/ask.css'
import css from './video.css'
import prototypeTheme from './shell/prototype.css'
import prototypeResults from './prototype-results.css'
import { Welcome } from './shell/pieces.jsx'
import { WORKBENCH_VIEW, showWorkbenchView } from './shell/narrow-pane.jsx'
import stageCss from './stage/styles/generated.css'

const panel='hypit-workbench'
const workspaceCache=panel+':private-workspaces'
const lastConversation=panel+':last-conversation'
const commands = [
  { name: 'video-trim', title: '剪辑视频', hint: '删减片段 · 粗剪', prompt: '请剪辑我上传的视频，剪辑要求是：' },
  { name: 'video-remake', title: '逐镜复刻', hint: '分析原片 · 逐镜方案', prompt: '请分析我上传的原片，按镜头制定复刻方案。' },
  { name: 'video-build', title: '制作成片', hint: '音画合成 · 导出', prompt: '请用本对话确认的素材和剪辑方案制作成片。' }
]
export const inject=['slots','remote','layout','sessions','workspaces','sidebarRight','uiWorkspace']
export async function apply(ctx){
  const style=document.createElement('style');style.textContent=theme+ask+css+prototypeTheme+prototypeResults+stageCss+reviewCss;document.head.append(style)
  ctx.effect(()=>()=>style.remove())
  const scope=ctx
    const dock=createDock(ctx),subs=new Set()
    let index={objects:[],sessions:{}},revision=0,loaded=false,refreshing,archive=null,target=null,entryRequest=0,lastSession=''
    let privateWorkspaces=[]
    try {
      const cached=JSON.parse(localStorage.getItem(workspaceCache)||'[]')
      if(Array.isArray(cached))privateWorkspaces=cached.filter(id=>typeof id==='string'&&id)
      lastSession=localStorage.getItem(lastConversation)||''
    } catch {}
    const notify=()=>{revision++;for(const fn of subs)fn()}
    const subscribe=fn=>{subs.add(fn);return ()=>subs.delete(fn)}
    const call=async input=>{const res=await scope.remote[SERVICE].request(input);if(!res?.ok||res.value?.error)throw Error(res?.value?.error?.message||res?.error?.message||'视频工作台暂时无法连接');return res.value}
    const refresh=()=>refreshing ||= call({op:'native-index'}).then(next=>{loaded=true;if(JSON.stringify(next)!==JSON.stringify(index)){index=next;notify()}}).finally(()=>{refreshing=null})
    const afterWrite=async()=>{await refreshing?.catch(()=>{});await refresh()}
    const ownership=studioSessionOwnership({dock,panelInfo:ctx.layout.panelInfo,sessions:ctx.sessions.list,workspaces:ctx.workspaces.list,notify,
      read:async()=>{
        const result=await call({op:'native-private-workspaces'})
        privateWorkspaces=result.ids
        try {localStorage.setItem(workspaceCache,JSON.stringify(result.ids))} catch {}
        return result
      }})
    const sessionObject=sid=>index.sessions[sid]||ownership.get(sid)
    const remember=sid=>{
      lastSession=sid
      try {localStorage.setItem(lastConversation,sid)} catch {}
    }
    const activate=async (sid,current=()=>true)=>{
      if(!current())return
      if(!sessionObject(sid))await ownership.load()
      if(!current())return
      archive=null
      await dock.open(sid)
      remember(sid)
    }
    const open=async (id,current=()=>true)=>{
      const result=await call({op:'native-open',id})
      if(!current())return
      if(result.archive){archive=result.object;notify();ctx.layout.selectPanel(panel);return}
      await activate(result.sessionId,current)
    }
    const enter=request=>{archive=null;target=request;entryRequest++;ctx.layout.selectPanel(panel);notify()}
    const home=()=>{if(!visible())enter(null)}
    const visible=()=>ctx.layout.panelInfo.getSnapshot().activePanelId==null?sessionObject(dock.mounted()):null
    const openChat=async (row,current)=>{
      if(row.virtual || row.legacy)return open(row.id,current)
      await call({op:'native-switch',id:row.id,sessionId:row.sessionId})
      await activate(row.sessionId,current)
    }
    const conversations=()=>{
      if(!loaded)return ownership.rows()
      const rows=Object.entries(index.sessions).filter(([,object])=>!object.missing).map(([sessionId,object])=>({
        sessionId,id:object.id,title:object.blank?'空白对话':object.conversationTitle,activityAt:object.activityAt,blank:object.blank,archived:object.archived,source:object.source,
      }))
      const bound=new Set(rows.map(row=>row.id))
      for(const object of index.objects){
        if(object.kind==='home'||bound.has(object.id))continue
        const legacy=object.kind==='archive'
        rows.push({sessionId:legacy?object.id:'artifact:'+object.id,id:object.id,title:object.title,
          activityAt:object.activityAt || Date.parse(object.updatedAt) || 0,archived:legacy,legacy,virtual:!legacy,source:object.source})
      }
      return ownership.conversations(rows)
    }
    const resume=async (current=()=>true)=>{
      await ownership.load()
      const row=ownership.resumeRow(lastSession)
      if(row){
        if(!current())return
        try {await activate(row.sessionId,current);return} catch {}
      }
      if(current())await open('home',current)
    }
    ctx.effect(() => registerRelatedStudio(panel, async (source, current) => {
      await ownership.load()
      const row = relatedConversation(ownership.rows(), source)
      if (!current()) return false
    if (row) {
        await activate(row.sessionId, current)
        return row.sessionId
      }
      await refresh()
      const related = relatedConversation(conversations(), source)
      if (!related || !current()) return false
      await openChat(related, current)
      return related.sessionId
    }))
    const sourceSession = source => {
      if (source?.kind !== 'dsh' || globalThis.__dshPluginWorkspaces?.has(source.id)) return ''
      const workspaces = ctx.workspaces.list?.getSnapshot()
      const members = workspaces?.items?.find(workspace => workspace.workspaceId === source.id)?.sessionIds || []
      const archived = new Set(workspaces?.archivedSessionIds)
      const sessions = ctx.sessions.list?.getSnapshot()?.byId || {}
      const available=members.filter(id => !index.sessions[id] && !archived.has(id) && sessions[id] && sessions[id].origin !== 'subagent')
      if(source.sessionId)return available.includes(source.sessionId)?source.sessionId:''
      return available
        .sort((left, right) => Number(sessions[right].updatedAt || 0) - Number(sessions[left].updatedAt || 0))[0] || ''
    }
    const sourceAction=source=>{
      if(source?.kind==='creator'){
        if(source.sessionId&&typeof globalThis.__dshMediaDesk?.openConversation==='function')
          return ()=>globalThis.__dshMediaDesk.openConversation(source.sessionId, undefined, { showChat: true })
        if(typeof globalThis.__dshMediaDeskOpen==='function')return ()=>globalThis.__dshMediaDeskOpen(source.id, { showChat: true })
      }
      const sid=sourceSession(source)
      return sid?()=>dock.open(sid):null
    }
    const config={id:panel,name:'视频工作台',agentName:'剪辑 Agent',placeholder:'说怎么剪、怎么包装，或者拖素材进来',accent:'video',home,headOnly:true,
      conversations, loadingConversations:()=>!loaded, openChat, onDirectoryChange:open=>open?refresh():undefined,
      newChat:async ()=>{
        const current=visible()
        if(current?.blank)return
        const {sessionId}=await call({op:'native-new',id:'home'})
        await activate(sessionId)
      },
      archiveChat:async row=>{
        const current=dock.mounted()===row.sessionId
        await call({op:'native-archive',id:row.id,sessionId:row.sessionId})
        await afterWrite()
        if(current)await resume()
      },
      restoreChat:async row=>{await call({op:'native-restore',id:row.id,sessionId:row.sessionId});await afterWrite()},
      target:(show,sid)=>{
        if(dock.mounted()!==sid)return null
        const o=index.sessions[sid]
        if(show.part==='project')
          return o?.id!==show.id && index.objects.some(item=>item.id===show.id) ? document.querySelector('.wb-project-history') : null
        if(!o||![o.draftId,o.id].includes(show.id)||['shots','remake'].includes(show.part))return null
        return resultTarget(document.querySelector('.vw-sheet'), show.part==='film'?'player':show.part)
      }}
    scope.effect(()=>installSidebarMask(ctx,{name:panel,label:'自媒体工作台',workspaceId:()=>[...privateWorkspaces,index.workspaceId,...Object.values(index.sessions).map(o=>o.privateWorkspace)],isOwned:ownership.owns,subscribe,refresh:ownership.load,loaded:()=>ownership.loaded()||loaded}))
    scope.effect(()=>ctx.layout.panelInfo.subscribe(()=>{if(ctx.layout.panelInfo.getSnapshot().activePanelId!==panel)archive=null}))
    scope.effect(()=>ownership.watch())
    const suggest=async text=>{
      const sid=dock.mounted()
      window.dispatchEvent(new CustomEvent('dsh:desk:note',{detail:{sessionId:sid}}))
      showWorkbenchView(sid,'chat')
      await new Promise(requestAnimationFrame)
      return putInComposer(ctx,sid,text,{append:true,isCurrent:()=>dock.mounted()===sid && Boolean(visible())})
    }
    function Receipt({props,toolName}){return <WorkbenchReceipt config={config} props={props} toolNames={new Set([toolName])}/>}
    function Frame({children,hero}){
      const frame=useRef(null),sid=useSyncExternalStore(dock.subscribe,dock.mounted)
      useSyncExternalStore(subscribe,()=>revision)
      const [session,setSession]=useState(''),[heroHost,setHero]=useState(null),[viewState,setViewState]=useState(null)
      const [planAnchor,setPlanAnchor]=useState(null)
      useLayoutEffect(() => observeFrameSession(frame.current, setSession), [sid, hero])
      const object=session===sid && sessionObject(sid)
      const active=object?.id
      const shownState=active && viewState?.id===active && viewState?.sessionId===sid ? viewState : null
      const result=shownState?.result
      const err=shownState?.error
      const draftId=object?.draftId
      useLayoutEffect(()=>{
        if(!active || !frame.current || object.kind==='clip' || object.kind==='home'){setPlanAnchor(null);return}
        const root=frame.current
        const find=()=>setPlanAnchor([...root.querySelectorAll('[data-vw-plan-anchor]')].findLast(node=>
          node.dataset.vwPlanAnchor===active||node.dataset.vwPlanAnchor===draftId) || null)
        const observer=new MutationObserver(find)
        observer.observe(root,{childList:true,subtree:true})
        find()
        return ()=>observer.disconnect()
      },[sid,active,draftId,object?.kind])
      useLayoutEffect(()=>{if(!active||!hero){setHero(null);return}const sync=()=>setHero(frame.current?.querySelector('[data-chain-overlay-fallback="conversation.composer"]')?.firstElementChild||null);sync();const ob=new MutationObserver(sync);ob.observe(frame.current,{subtree:true,childList:true});return ()=>ob.disconnect()},[active,hero])
      const reader=useRef(null)
      const update=async(fresh=false)=>{
        const current=reader.current
        if(!current || current.id!==active || current.sessionId!==sid)return
        if(fresh && current.pending)await current.pending.catch(()=>{})
        if(reader.current!==current)return
        // A slow read still gets to render. Polling shares it instead of invalidating it every tick.
        current.pending ||= call({op:'native-result',id:active,sessionId:sid}).then(result=>{
          if(reader.current!==current)return
          const signature=JSON.stringify(result)
          if(current.signature!==signature){
            current.signature=signature
            current.busy=result.phase==='processing' || result.environmentPending
            setViewState({id:active,sessionId:sid,result})
          }
        },error=>{
          current.signature=undefined
          if(reader.current===current)setViewState(previous=>({id:active,sessionId:sid,result:previous?.id===active&&previous?.sessionId===sid?previous.result:null,error:error.message}))
          throw error
        }).finally(()=>{current.pending=null})
        return current.pending
      }
      useEffect(()=>{if(!active)return
        const current={id:active,sessionId:sid,pending:null}
        reader.current=current
        const stopReading=watchStudioResult({sessions:ctx.sessions,sessionId:sid,read:update,isBusy:()=>current.busy})
        const notice=watchNotices(frame.current,ctx.sessions.binding(sid)?.eventSource)
        const receipts=watchWorkbenchReceipts(scope,ctx.sessions,sid,Receipt)
        const answers=watchWorkbenchAnswers(frame.current,ctx.sessions,sid)
        const labels=watchWorkbenchAgentLabels(frame.current,config.agentName)
        const reveal=e=>{if(e.detail?.sessionId===sid)window.dispatchEvent(new CustomEvent(e.detail.view==='chat'?'dsh:desk:note':'dsh:desk:result',{detail:{sessionId:sid}}))}
        const jump=e=>{
          if(e.detail.sessionId!==sid)return
          if(e.detail.show?.part==='project'){
            if(index.objects.some(item=>item.id===e.detail.show.id))open(e.detail.show.id).catch(error=>setViewState({id:active,sessionId:sid,error:error.message}))
            return
          }
          reveal(e)
          if(config.target(e.detail.show,sid))revealResult(frame.current?.querySelector('.vw-sheet'),e.detail.show.part==='film'?'player':e.detail.show.part)
        }
        window.addEventListener(WORKBENCH_VIEW,reveal)
        window.addEventListener(SHOW_RECEIPT,jump)
        return ()=>{reader.current=null;stopReading();notice?.();receipts?.();answers?.();labels?.();window.removeEventListener(SHOW_RECEIPT,jump);window.removeEventListener(WORKBENCH_VIEW,reveal)}
      },[sid,active])
      
      const anchor=active && planAnchor && [active,draftId].includes(planAnchor.dataset.vwPlanAnchor) &&
        frame.current?.contains(planAnchor) ? planAnchor : null
      const planCard=active&&(anchor||result?.review) ? <VideoShotReview key={sid+':'+active} review={result?.review} suggest={suggest}/> : null
      return <DeskTable config={config} object={active?object:null} sessionId={sid} switchDesk={id=>ctx.layout.selectPanel(id)}
        commands={active ? commands : []} onCommand={item => suggest(item.prompt)}
        frameRef={frame} frameProps={{className:'vw-frame','data-wb-shell':active?'':undefined,'data-wb-accent':active?'video':undefined,'data-vw-hero':active&&hero?'':undefined}}
        sourceLabel={object?.source?.title} onSource={sourceAction(object?.source)}
        chat={<div className="vw-chat">{children}
        {planCard && (anchor ? createPortal(planCard,anchor) : <div className="vw-plan-fallback">{planCard}</div>)}
        {heroHost&&active&&createPortal(<Welcome accent="video" className="vw-welcome" name="剪辑 Agent" title="这条视频想怎么剪？" description="把视频拖进来，或直接说你想怎么处理。" suggestions={['把口误都删了','做成整片','只留前 30 秒']} suggest={suggest} />,heroHost)}</div>}
        extras={active&&<WorkbenchComposer config={config} frame={frame}/>}
        result={<aside className="wb-result-pane vw-result-pane" aria-label="视频成果">
            {err&&<p role="alert">{err}</p>}
            {result?<VideoResult key={sid+':'+active} object={object} sessionId={sid} result={result} call={call} refresh={()=>update(true)} suggest={suggest}/>
              :!err&&<p role="status" className="vw-empty vw-muted">正在读取视频成果…</p>}
          </aside>} />
    }
    function Entry(){
      useSyncExternalStore(subscribe,()=>revision)
      const [attempt,retry]=useState(0)
      const old=archive,[log,setLog]=useState([]),[err,setErr]=useState('')
      useEffect(()=>{let live=true
        const current=()=>live && ctx.layout.panelInfo.getSnapshot().activePanelId===panel
        setErr('')
        async function show(){if(old){const r=await call({op:'native-result',id:old.id});if(live)setLog(r.archive);return}
          const next=target;target=null
          if(!next)return resume(current)
          await ownership.load();if(!current())return
          const candidate=next.sessionId && ownership.rows().find(row=>row.sessionId===next.sessionId)
          if(candidate && !candidate.archived && (candidate.path===next.project || candidate.id==='clip:'+next.project))return activate(next.sessionId,current)
          await refresh();if(!current())return
          const o=index.objects.find(v=>v.path===next.project||v.id==='clip:'+next.project)
          if(next?.sessionId){
            const session=index.sessions[next.sessionId]
            if(!o || session?.id!==o.id || session.missing || session.archived)throw Error('这段视频工作台对话已归档或暂时无法打开。')
            await activate(next.sessionId,current)
          }
          else if(o)await open(o.id,current)
          else await resume(current)}
        show().catch(e=>{if(live)setErr(e.message)});return ()=>{live=false}
      },[old,entryRequest,attempt])
      if(err)return <div role="alert">{err} <button onClick={()=>retry(n=>n+1)}>重试</button> <button onClick={()=>ctx.layout.selectPanel('media-desk')}>回自媒体工作台</button></div>
      if(!old)return <p role="status">正在打开视频工作台…</p>
      return <DeskTable config={config} object={old} sessionId={old.id} switchDesk={id=>ctx.layout.selectPanel(id)}
        frameProps={{className:'vw-frame','data-wb-shell':'','data-wb-accent':'video'}} result={<p>旧版对话记录 · 只读</p>} chat={
        <section className="vw-archive"><button onClick={home}>返回对话</button><h2>{old.title}</h2>{log.map((m,i)=><article key={i}><strong>{m.role==='user'?'你':'剪辑 Agent'}</strong><p>{m.text}</p></article>)}</section>
      } />
    }
    globalThis.__dshVideoWorkbench={version:2,open:enter,handoff:t=>{enter(t);return true}}
    scope.effect(()=>()=>{delete globalThis.__dshVideoWorkbench})
    scope.slots.inject('conversation.hero.frame',()=>scope.slots.register({name:'conversation.hero.frame',id:'video-workbench:frame'},Frame))
    scope.slots.inject('main',()=>scope.slots.register({name:'main',key:panel},Entry))

}
apply.inject=inject
export default apply
