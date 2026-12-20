import {createHash, randomUUID} from 'node:crypto'
import {local,parse} from './language.js'

const active = item => ['open','paused','asked'].includes(item.status)
const fingerprint = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export function policy(options={}) {
  const cfg={zone:null,quiet:[22,8],cooldownMinutes:10,dailyLimit:1,perLoopLimit:1,...options}
  if (!cfg.zone) throw Error('需提供主人当前时区')
  local(0,cfg.zone)
  if (!Array.isArray(cfg.quiet)||cfg.quiet.length!==2||
      cfg.quiet.some(h=>!Number.isInteger(h)||h<0||h>23)||
      [cfg.cooldownMinutes,cfg.dailyLimit,cfg.perLoopLimit].some(n=>!Number.isSafeInteger(n)||n<0)) {
    throw Error('请检查勿扰时间、冷却和次数配置')
  }
  return cfg
}

// All host-specific storage and identity translation is confined to a port.
// The host must authenticate callbacks before constructing a principal.
export function access(state,principal) {
  const {channel,actor,verified,scope,source}=principal
  if (!state.ownerId || !actor || verified!==true || scope!=='private'||source!=='direct'||
      !['qq','bili-dm'].includes(channel)||state.bindings?.[channel]!==actor||
      state.enabled!==true) throw Error('未获授权的私人入口')
  const data=state.reminisce??{version:1,ownerId:state.ownerId,names:{},items:[],seen:{},
    pending:[],history:[],busy:false,lastContact:null}
  if(data.version!==1||data.ownerId!==state.ownerId) throw Error('牵挂数据版本或归属不匹配')
  return data
}

function viewOf(data) {
  // Both view() and list replies cross the coordinator's trust boundary.
  // Expose only public fields, including on older or detached reservations.
  const pending=data.pending.map(({channel,at,id,revision})=>{
    const summary={channel,at}
    if(id!=null) summary.id=id
    if(revision!=null) summary.revision=revision
    return summary
  })
  return structuredClone({names:data.names,items:data.items.filter(active),pending,busy:data.busy})
}

function change(data,intent,meta,ref,forgetSources) {
  const {op}=intent
  if (op==='list') return {status:'list',...viewOf(data)}
  if (op==='busy') {
    data.busy=intent.busy
    return {status:intent.busy?'busy':'available'}
  }
  if (op==='name') {
    data.names[intent.role]=intent.value
    return {status:'renamed',role:intent.role}
  }
  const clarify={status:'clarify',reply:op==='resolve'?'你说的是哪一件呀？':'这件事我还没对上，能说具体一点吗？'}
  if(op==='clarify') return clarify
  if(op==='create') {
    const item={id:randomUUID(),topic:intent.topic,sourceRefs:[ref],visibility:'owner_private',
      hint:intent.hint??null,question:intent.question??null,status:'open',revision:1,
      sensitive:intent.sensitive||meta.sensitive===true,askCount:0,date:null,notBefore:null,
      ...intent.timing}
    data.items.push(item)
    return {status:'open',id:item.id,revision:1,reply:'记住啦。'}
  }
  if(op==='context') {
    const matches=data.items.filter(i=>i.hint===intent.hint&&i.status==='open'&&!i.sensitive&&i.question)
    if(data.busy||matches.length!==1) return {status:'ignored'}
    const [item]=matches
    // This is a proposed in-conversation reply, never an autonomous delivery.
    return {status:'context',id:item.id,revision:item.revision,reply:item.question+'呀？'}
  }
  // Never silently fall back to a different item after a stale reply reference.
  const matches=data.items.filter(i=>
    (active(i)||op==='forget') &&
    (!meta.targetId||i.id===meta.targetId) &&
    (!meta.replyEventId||i.sourceRefs.includes(meta.replyEventId)))
  if(matches.length!==1) return clarify
  const [item]=matches
  if (meta.expectedRevision!=null && meta.expectedRevision!==item.revision) return clarify
  if(op==='forget') {
    // A host may opt into a wider, transactional erase. Never infer its
    // target merely because a single item happens to remain.
    if (forgetSources && (meta.targetId!==item.id || meta.expectedRevision!==item.revision)) {
      return {status:'clarify',reply:'请确认要忘掉的事项和最新版本。'}
    }
    const linked=forgetSources?.(item)
    data.items=data.items.filter(i=>i!==item)
    // Unknown deliveries still block retries, but keep no item association.
    for(const claim of data.pending) if(claim.id===item.id) delete claim.id
    if (linked) return {status:'forgotten',linked,reply:'已清理关联的近期记录，索引待核对。归档和备份未清除。'}
    return {status:'forgotten',reply:'这条牵挂已删除，原聊天和备份未清除。'}
  }
  switch(op) {
    case 'move': Object.assign(item,intent.timing); break
    case 'edit': item.topic=intent.topic; item.hint=null; item.question=null; break
    case 'pause': item.status='paused'; break
    case 'resume':
      if (item.status!=='paused') return clarify
      item.status=item.askCount?'asked':'open'
      break
    case 'cancel': item.status='cancelled'; break
    case 'resolve': item.status='resolved'; break
    default: throw Error('未知操作')
  }
  item.sensitive ||= intent.sensitive===true || meta.sensitive===true
  item.revision++
  item.sourceRefs.push(ref)
  return {status:item.status,id:item.id,revision:item.revision}
}

export function candidate(state,principal,cfg,now) {
  const data=access(state,principal)
  const {hour,date}=local(now,cfg.zone)
  const [from,to]=cfg.quiet
  const quiet=from>to?hour>=from||hour<to:hour>=from&&hour<to
  if (quiet||data.busy||state.allowPreview!==true||data.pending.length||
      (data.lastContact!==null && now-data.lastContact<cfg.cooldownMinutes*60000)) return null
  if(data.history.filter(at=>local(at,cfg.zone).date===date).length>=cfg.dailyLimit) return null
  const item=data.items.filter(i=>['open','asked'].includes(i.status) && !i.sensitive &&
    i.visibility==='owner_private' && i.askCount<cfg.perLoopLimit &&
    i.notBefore!=null && now>=i.notBefore && now-i.notBefore<86400000 &&
    (i.lastAsk==null||local(i.lastAsk,cfg.zone).date!==date))
    .sort((a,b)=>a.notBefore-b.notBefore)[0]
  if (!item) return null
  return {id:item.id,revision:item.revision,channel:principal.channel,
    text:item.topic.endsWith('怎么样')?item.topic+'啦？':'上次说的「'+item.topic+'」，后来怎么样啦？'}
}

export function createReminisce(port,options) {
  const cfg=policy(options)
  return Object.freeze({
    view(principal) { return viewOf(access(port.read(),principal)) },
    preview(principal) { return candidate(port.read(),principal,cfg,port.now()) },
    async receive(principal) {
      const meta=structuredClone(principal)
      return port.tx(state=>{
        const data=access(state,meta)
        const {eventId,messageId,channel,actor}=meta
        const event=state.event(eventId)
        if(!eventId||!messageId||!event||event.id!==eventId||event.channel!==channel||event.actor!==actor||
           event.messageId!==messageId||event.ownerDirect!==true||!Number.isFinite(event.at)) {
          throw Error('无法核实原私信事件')
        }
        const key=fingerprint([channel,messageId])
        if(Object.hasOwn(data.seen,key)) return {status:'duplicate'}
        const intent=parse(event.text,event.at,event.zone??cfg.zone,meta.confirmed===true)
        state.reminisce=data
        data.lastContact=Math.max(data.lastContact??0,event.at)
        if(intent.op==='ignored') return {status:'ignored'}
        data.seen[key]=true
        // An out-of-order correction must never overwrite a newer decision.
        if (data.lastChange!=null && event.at<data.lastChange && intent.op!=='list') {
          return {status:'clarify',reply:'这条消息到得有点晚，按哪个版本来呀？'}
        }
        if (!['list','context','clarify'].includes(intent.op)) data.lastChange=event.at
        return change(data,intent,meta,eventId,state.forgetSources)
      })
    }
  })
}
