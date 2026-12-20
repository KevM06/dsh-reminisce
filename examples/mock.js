import {fixturePort} from "./port.js"
// Offline only. This fixture imitates a single shared store, never a transport.
import {readFileSync, writeFileSync, renameSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {createReminisce} from '../lib/reminisce.js'
import {simulation} from '../lib/simulation.js'

const config = JSON.parse(readFileSync(new URL('./config.json', import.meta.url)))
export const qq = {channel:'qq', actor:'30', verified:true, scope:'private', source:'direct'}
export const bili = {...qq, channel:'bili-dm', actor:'20'}

export function sandbox(file, options={}) {
  let now = Date.parse('2026-12-18T18:00:00Z')
  let memory = {events:[],ownerId:'demo-owner',enabled:true,allowPreview:true,bindings:{qq:'30','bili-dm':'20'}}
  let tail = Promise.resolve()
  const store = {
    now:()=>now,
    read() {
      if (file) {
        try { return JSON.parse(readFileSync(file,'utf8')) }
        catch (e) { if(e.code !== 'ENOENT') throw e }
      }
      return structuredClone(memory)
    },
    tx(fn, after) {
      const task = tail.then(async()=>{
        const state = store.read()
        const value = await fn(state)
        if (file) {
          writeFileSync(file+'.tmp', JSON.stringify(state), {mode:0o600})
          renameSync(file+'.tmp',file)
        } else memory = structuredClone(state)
        return after ? after(value) : value
      })
      tail = task.catch(()=>{})
      return task
    }
  }
  const settings = {...config,...options}
  const api = createReminisce(fixturePort(store),settings)
  const sim = simulation(fixturePort(store),settings)
  async function say(from, text, extra={}) {
    const {messageId=randomUUID(), ...rest} = extra
    const key = 'incoming:'+from.channel+':'+messageId
    const event = await store.tx(s=>{
      const old=s.events.find(e=>e.key===key)
      if(old) return old
      const e={id:randomUUID(),key,at:now,messageId,channel:from.channel,actor:from.actor,
        ownerDirect:from.verified===true && from.scope==='private' && from.source==='direct' &&
          from.actor===s.bindings[from.channel],text}
      s.events.push(e)
      return e
    })
    return api.receive({...from,...rest, messageId,eventId:event.id})
  }
  return {store,api,sim,say, set:iso=>{now=Date.parse(iso)}, advance:minutes=>{now+=minutes*60000}}
}
