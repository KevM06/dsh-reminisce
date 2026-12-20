// Portable contract tests. No external checkout, disk state or real accounts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'

const qq = { channel: 'qq', actor: 'example-A', scope: 'private', source: 'direct', verified: true }
const alt = { ...qq, actor: 'example-B' }
const bili = { ...qq, channel: 'bili-dm', actor: 'example-mid' }
const at = Date.parse('2026-12-18T18:00:00Z')
const denied = /未获授权/
const invalid = /无法核实/

function observation({ actor }, text = '记住，改天去画展') {
  return {
    id: 'ev-' + actor, kind: 'observed', origin: 'qq-channel', actor, at, target: 'qq:' + actor,
    key: 'qq-channel:' + actor + ':42:user', text: '【QQ频道｜测试用户对鱼仔说】' + text,
    data: {
      syncOrigin: 'qq-channel', source: 'astrbot-qq-shared-memory', channel: 'qq',
      channelRole: 'shared_owner_channel', accountRole: 'owner', ownerAccount: actor,
      senderId: actor, selfId: 'example-bot', role: 'user', messageId: '42', canonical: true,
    },
  }
}

function fixture() {
  const a = observation(qq)
  const b = observation(alt, '取消')
  const dm = {
    id: 'dm', at, actor: bili.actor, origin: 'owner', verifiedRole: 'owner', kind: 'received',
    channel: 'bili-dm', key: 'incoming:bili-dm:42', externalMessageId: '42',
    target: 'dm:' + bili.actor, data: { visibility: 'private' }, text: '明天 15:00 问我画展怎么样',
  }
  const state = { events: [a,b,dm], settings: { paused: false } }
  const accounts = new Set([qq.actor, alt.actor])
  const life = {
    policy: { enabled: true, paused: false }, identity: { owner: { mid: bili.actor } },
    now: () => at + 30 * 3600000,
    read: () => structuredClone(state),
    tx: async fn => {
      const copy = structuredClone(state)
      const result = await fn(copy)
      Object.assign(state, copy)
      return result
    },
  }
  const options = { life, verifiedQQAccounts: accounts, zone:'America/Los_Angeles' }
  const open = { ...options, enableIntake:true, allowPreview:true }
  return { a,b,dm,state,life,accounts,options,open,host:createWhale01Host(open) }
}

test('W01 closed by default, no raw port, schedules or send capability',async()=>{
  const {options, life} = fixture()
  const host = createWhale01Host(options)
  assert.deepEqual(Object.keys(host).sort(), ['preview','receive','view'])
  life.read = () => assert.fail('denied request reached the store')
  await assert.rejects(host.receive(qq,'event'),denied)
  assert.throws(()=>host.view(bili),denied)
  assert.throws(()=>host.preview(qq),denied)
})

test('W02 reject malformed account collections, including strings and blank entries',()=>{
  const {open}=fixture()
  for (const value of ['12345', null, [null], [{}], [1], [''], [' ab '], new Set([' '])]) {
    assert.throws(()=>createWhale01Host({...open, verifiedQQAccounts:value}),/verifiedQQAccounts/)
  }
})

test('W03 two verified accounts can use the same platform message ID',async()=>{
  const {host,a,b,state}=fixture()
  const initial = await host.receive(qq,a.id)
  assert.equal((await host.receive(qq,a.id)).status,'duplicate')
  await assert.rejects(host.receive(qq,b.id),invalid)
  const cancelled = await host.receive(alt,b.id)
  assert.equal(cancelled.id,initial.id)
  assert.equal(cancelled.status,'cancelled')
  assert.deepEqual(host.view(bili).items,[])
  assert.equal(Object.keys(state.reminisce.seen).length,2)
})

test('W04 revoking one QQ identity blocks its reads, intake and previews immediately',async()=>{
  const {host,dm,a,accounts}=fixture()
  await host.receive(bili,dm.id)
  assert.ok(host.preview(qq))
  accounts.delete(qq.actor)
  for(const caller of [qq, 'qq', {...alt, verified:false}, {...alt, scope:'group'}, {...alt, source:'share'}]) {
    assert.throws(()=>host.view(caller),denied)
    assert.throws(()=>host.preview(caller),denied)
    await assert.rejects(host.receive(caller,a.id),denied)
  }
  assert.equal(host.view(alt).items.length,1)
  assert.ok(host.preview(bili))
})

test('W05 recheck revocation and event provenance after acquiring the write lock',async()=>{
  for (const revoke of [true,false]) {
    const {life, accounts, state, a, host}=fixture()
    const tx=life.tx
    life.tx=async fn=>{
      if (revoke) accounts.delete(qq.actor)
      else a.data.role = 'assistant'
      return tx(fn)
    }
    await assert.rejects(host.receive(qq,a.id),revoke?denied:invalid)
    assert.equal(state.reminisce,undefined)
  }
})

test('W06 reject inconsistent QQ routing, provenance and public observations',async()=>{
  for (const patch of [{key:''}, {target:'group:x'}, {actor:'stranger'},
       {data:{channelRole:'group'}}, {data:{visibility:'public'}}, {data:{syncOrigin:'model'}},
       {data:{senderId:''}}, {data:{selfId:qq.actor}}, {data:{canonical:false}}, {data:{role:'assistant'}}]) {
    const {host,a}=fixture()
    if (patch.data) Object.assign(a.data,patch.data)
    else Object.assign(a,patch)
    await assert.rejects(host.receive(qq,a.id),invalid)
  }
})

test('W07 only accept the current owner’s private Bilibili inbox',async()=>{
  for (const patch of [{key:''},{target:'dm:other'},{data:{visibility:'public'}},
                       {origin:'external'},{verifiedRole:'self'}]) {
    const {host,dm}=fixture()
    Object.assign(dm,patch)
    await assert.rejects(host.receive(bili,dm.id),invalid)
  }
  const {host,life}=fixture()
  life.identity.owner.mid='different-owner'
  assert.throws(()=>host.view(qq),denied)
  assert.throws(()=>host.view(bili),denied)
})

test('W08 host policy and persisted pause independently suppress previews',async()=>{
  const {host,life,state,dm}=fixture()
  await host.receive(bili,dm.id)
  assert.ok(host.preview(qq))
  state.settings.paused=true
  assert.equal(host.preview(qq),null)
  state.settings.paused=false
  life.policy.paused=true
  assert.equal(host.preview(bili),null)
  life.policy.enabled=false
  assert.throws(()=>host.view(qq),denied)
})
