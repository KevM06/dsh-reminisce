// A deterministic receipt simulator only. Not exposed as a DSH service.
import {randomUUID} from 'node:crypto'
import {access,candidate,policy} from './reminisce.js'

export function simulation(port,options) {
  const cfg=policy(options)
  const calls=[]
  async function confirm(token,outcome) {
    if (!['sent','not-sent'].includes(outcome)) throw Error('需要明确回执')
    return port.tx(state=>{
      const data=state.reminisce
      const pending=data?.pending.find(p=>p.token===token)
      if(!pending||data.ownerId!==state.ownerId) throw Error('无待核对记录')
      data.pending=data.pending.filter(p=>p!==pending)
      if(outcome==='sent') {
        const item=data.items.find(i=>i.id===pending.id)
        data.history.push(pending.at)
        if(item) {
          item.askCount++
          item.lastAsk=pending.at
          if(item.status==='open') item.status='asked'
          item.revision++
        }
      }
      return outcome
    })
  }
  async function send(principal,draft,outcome='sent') {
    const actor=structuredClone(principal)
    const ticket=structuredClone(draft)
    const token=await port.tx(state=>{
      const now=port.now()
      const current=candidate(state,actor,cfg,now)
      if(!ticket||!current||Object.keys(current).some(k=>ticket[k]!==current[k])) return null
      const claim={id:current.id,channel:actor.channel,at:now,token:randomUUID()}
      access(state,actor).pending.push(claim)
      return claim.token
    },committed=>{
      if(committed) calls.push({token:committed,channel:actor.channel})
      return committed
    })
    if(!token) return 'blocked'
    if(outcome==='timeout') return 'unknown'
    return confirm(token,outcome)
  }
  return {calls,send,confirm}
}
