// Portable contract tests. No external checkout, disk state or real accounts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'
import { createWhale01Control } from 'dsh-reminisce/adapters/whale01/control'

const qq = { channel: 'qq', actor: 'example-A', scope: 'private', source: 'direct', verified: true }
const alt = { ...qq, actor: 'example-B' }
const bili = { ...qq, channel: 'bili-dm', actor: 'example-mid' }
const at = Date.parse('2026-12-18T18:00:00Z')
const denied = /未获授权/
const invalid = /无法核实/

function observation({ actor }, text = '记住，改天去画展', messageId = '42') {
  return {
    id: 'ev-' + actor, kind: 'observed', origin: 'qq-channel', actor, at, target: 'qq:' + actor,
    key: 'qq-channel:' + actor + ':' + messageId + ':user', text: '【QQ频道｜测试用户对鱼仔说】' + text,
    data: {
      syncOrigin: 'qq-channel', source: 'astrbot-qq-shared-memory', channel: 'qq',
      channelRole: 'shared_owner_channel', accountRole: 'owner', ownerAccount: actor,
      senderId: actor, selfId: 'example-bot', role: 'user', messageId, canonical: true,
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
       {channel:'group'}, {visibility:'public'}, {verifiedRole:'self'}, {deleted:true}, {withdrawn:true},
       {data:{selfId:undefined}}, {data:{senderId:''}}, {data:{selfId:qq.actor}}, {data:{canonical:false}}, {data:{role:'assistant'}}]) {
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

test('W09 协调权限独立于普通入口，撤权后无法占位和结算', async () => {
  const { open, host, dm, accounts } = fixture()
  await host.receive(bili, dm.id)
  const draft = host.preview(qq)
  assert.ok(draft)
  const disabled = createWhale01Control(open)
  await assert.rejects(disabled.reserve(qq, draft), /未启用/)
  await assert.rejects(disabled.settle(qq, 'fake', 'sent'), /未启用/)
  await assert.rejects(disabled.repairIndex(bili), /未启用/)
  assert.throws(() => createWhale01Control({ ...open, enableCoordination:'true' }), /布尔值/)
  const enabled = createWhale01Control({ ...open, enableCoordination:true })
  assert.deepEqual(Object.keys(enabled).sort(), ['repairIndex', 'reserve', 'settle'])
  const claim = await enabled.reserve(qq, draft)
  assert.equal(claim.status, 'reserved')
  accounts.delete(qq.actor)
  await assert.rejects(enabled.reserve(qq, draft), denied)
  await assert.rejects(enabled.settle(qq, claim.token, 'sent'), denied)
  assert.equal(await enabled.settle(bili, claim.token, 'not-sent'), 'not-sent')
})

function privacyFixture() {
  const f = fixture()
  f.state.revision = 7
  f.life.rebuildIndex = () => ({ status:'ok', revision:f.state.revision })
  f.dm.text = '把这件事忘掉'
  const redactSources = (state, ids) => {
    assert.deepEqual(ids, [f.a.id])
    state.events = state.events.filter(e => !ids.includes(e.id))
    return { scope:'linked-hot', sources:ids.length, memories:0 }
  }
  const opts = { ...f.open, redactSources }
  return { ...f, opts, host:createWhale01Host(opts), control:createWhale01Control(opts) }
}

test('W10 关联遗忘要求明确目标和版本，忽略消息附带的伪造来源', async () => {
  for (const exact of [false, true]) {
    const { a, dm, host, state, control } = privacyFixture()
    const { id, revision } = await host.receive(qq, a.id)
    const result = await host.receive(bili, dm.id, {
      targetId:id, expectedRevision:exact ? revision : undefined, sourceRefs:[dm.id],
    })
    assert.equal(result.status, exact ? 'forgotten' : 'clarify')
    assert.equal(host.view(qq).items.length, exact ? 0 : 1)
    assert.equal(state.events.some(e => e.id === a.id), !exact)
    if (exact) assert.deepEqual(result.linked, { scope:'linked-hot', sources:1, memories:0, index:'rebuilt' })
    assert.equal(await control.repairIndex(qq), 'idle')
  }
})

test('W11 宿主拒绝、缺少回执或来源撤权时整笔回滚，不能虚报已忘掉', async () => {
  for (const mode of ['reject','invalid','revoked','archived']) {
    const { a, dm, opts, state, accounts } = privacyFixture()
    const host = createWhale01Host({ ...opts, redactSources(s, ids) {
      opts.redactSources(s, ids)
      if (mode === 'reject') throw Error('mixed')
      return { scope:'linked-hot', sources:0, memories:0 }
    } })
    const { id, revision } = await host.receive(qq, a.id)
    if (mode === 'revoked') accounts.delete(qq.actor)
    if (mode === 'archived') state.events = state.events.filter(e => e.id !== a.id)
    const before = structuredClone(state)
    await assert.rejects(host.receive(bili, dm.id, { targetId:id, expectedRevision:revision }),
      /mixed|未确认|归档或已撤权/)
    assert.deepEqual(state, before)
  }
})

test('W12 索引重建失败时保留重试标志，重启后核对版本并按权限修复', async () => {
  const { a, dm, host, life, state, accounts, opts } = privacyFixture()
  const { id, revision } = await host.receive(qq, a.id)
  life.rebuildIndex = () => { throw Error('fixture only') }
  const result = await host.receive(bili, dm.id, { targetId:id, expectedRevision:revision })
  assert.equal(result.linked.index, 'pending')
  assert.match(result.reply, /待核对/)
  assert.equal(host.view(bili).items.length, 0)
  assert.equal(state.reminisce.indexPending, true)
  assert.equal(JSON.stringify(state.reminisce).includes(a.id), false)
  const reopened = createWhale01Control(opts)
  accounts.delete(qq.actor)
  await assert.rejects(reopened.repairIndex(qq), denied)
  life.rebuildIndex = () => ({ status:'ok', revision:1 })
  await assert.rejects(reopened.repairIndex(bili), /版本/)
  assert.equal(state.reminisce.indexPending, true)
  life.rebuildIndex = () => ({ status:'ok', revision:state.revision })
  assert.equal(await reopened.repairIndex(bili), 'rebuilt')
  assert.equal(await reopened.repairIndex(bili), 'idle')
  assert.equal(state.reminisce.indexPending, undefined)
})

test('W13 默认遗忘不扩大范围，缺失宿主能力时拒绝启用', async () => {
  const { a, dm, open, host, state } = fixture()
  assert.throws(() => createWhale01Host({ ...open, redactSources() {} }), /rebuildIndex/)
  dm.text = '忘掉'
  const { id, revision } = await host.receive(qq, a.id)
  const result = await host.receive(bili, dm.id, { targetId:id, expectedRevision:revision, redactSources:true })
  assert.equal(result.status, 'forgotten')
  assert.equal(result.linked, undefined)
  assert.ok(state.events.some(e => e.id === a.id))
})

test('W14 主人停用主动联系、宿主准备问候或私信待核对时，两端均让出机会', async () => {
  const { host, dm, open, state } = fixture()
  const control = createWhale01Control({ ...open, enableCoordination:true })
  await host.receive(bili, dm.id)
  const draft = host.preview(qq)
  assert.ok(draft)
  for (const patch of [
    { affect:{ initiativeBlocked:true } },
    ...['generating', 'ready', 'dispatching', 'uncertain'].map(status =>
      ({ affect:{ pendingInitiative:{ status } } })),
    { pending:{ op:{ channel:'dm', phase:'prepared' } } },
  ]) {
    Object.assign(state, { affect:{}, pending:{} }, patch)
    assert.equal(host.preview(bili), null)
    assert.deepEqual(await control.reserve(qq, draft), { status:'blocked' })
  }
  state.pending = { op:{ channel:'comment' } }
  const claim = await control.reserve(qq, draft)
  assert.equal(claim.status, 'reserved')
  state.affect.initiativeBlocked = true
  const [pending] = host.view(bili).pending
  assert.equal(Object.hasOwn(pending, 'token'), false)
  assert.equal(await control.settle(bili, claim.token, 'not-sent'), 'not-sent')
})

test('W15 普通视图仅返回占位摘要，受信协调器仍可跨端结算', async () => {
  const { host, dm, open, state } = fixture()
  const control = createWhale01Control({ ...open, enableCoordination:true })
  await host.receive(bili, dm.id)
  const draft = host.preview(qq)
  assert.ok(draft)
  const claim = await control.reserve(qq, draft)
  assert.equal(claim.status, 'reserved')
  const { at, channel, id, revision } = claim
  // Adding a private field later must not silently extend the public API.
  state.reminisce.pending[0].receipt = { internal:claim.token }
  for (const caller of [qq, bili]) {
    const view = host.view(caller)
    assert.equal(JSON.stringify(view).includes(claim.token), false)
    assert.deepEqual(view.pending, [{ at, channel, id, revision }])
    view.pending[0].channel = 'changed'
    assert.equal(host.preview(caller), null)
  }
  assert.equal(state.reminisce.pending[0].channel, channel)
  assert.equal(state.reminisce.pending[0].token, claim.token)
  assert.equal(await control.settle(bili, claim.token, 'not-sent'), 'not-sent')
  assert.deepEqual(host.view(qq).pending, [])
})

test('W16 未知回执在重启后的两端列表查询中仍保密，兼容旧占位', async () => {
  const { host, dm, open, state } = fixture()
  const control = createWhale01Control({ ...open, enableCoordination:true })
  await host.receive(bili, dm.id)
  const claim = await control.reserve(qq, host.preview(qq))
  assert.equal(claim.status, 'reserved')
  assert.equal(await control.settle(qq, claim.token, 'unknown'), 'unknown')
  // Older stored reservations have no revision. Keep their shape on read.
  delete state.reminisce.pending[0].revision
  state.reminisce.pending[0].internal = { alias:claim.token }
  const reopened = createWhale01Host(open)
  for (const [i, text] of ['查看牵挂','牵挂列表','还有什么待办','查看待办'].entries()) {
    const caller = i % 2 ? bili : qq
    const messageId = 'list-' + i
    const event = caller === qq ? observation(qq, text, messageId) : {
      ...dm, key:'incoming:bili-dm:' + messageId, externalMessageId:messageId, text,
    }
    event.id = 'query-' + i
    event.at = open.life.now()
    state.events.push(event)
    const result = await reopened.receive(caller, event.id)
    assert.equal(result.status, 'list')
    assert.equal(JSON.stringify(result).includes(claim.token), false)
    assert.deepEqual(result.pending, [{ channel:'qq', at:claim.at, id:claim.id }])
  }
  assert.equal(state.reminisce.pending[0].token, claim.token)
  assert.equal(await control.settle(bili, claim.token, 'sent'), 'sent')
  assert.equal(reopened.view(qq).items[0].askCount, 1)
  assert.deepEqual(reopened.view(qq).pending, [])
})
