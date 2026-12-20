// Portable plugin-side contract. C23 and C24 exercise the real host gate.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'
import { createWhale01Control } from 'dsh-reminisce/adapters/whale01/control'
import { createWhale01Coordinator } from 'dsh-reminisce/adapters/whale01/coordinator'

const qq = { actor:'test-qq', channel:'qq', verified:true, source:'direct', scope:'private' }
const bili = { ...qq, actor:'test-bili', channel:'bili-dm' }
const other = { ...qq, actor:'another-qq' }
const no = { status:'not-sent', verified:true }
const sent = { status:'sent', receipt:'example-receipt' }
const due = Date.parse('2026-12-19T23:01Z')

function fixture() {
  let clock = due
  let state = {
    events:[], pending:{}, settings:{},
    reminisce:{ version:1, ownerId:'owner', names:{}, seen:{}, pending:[], history:[], busy:false,
      lastContact:null, items:[{ id:'plan', status:'open', topic:'画展', visibility:'owner_private',
        notBefore:due, revision:1, sourceRefs:[], askCount:0 }] },
  }
  const accounts = new Set([qq.actor, other.actor])
  const faults = {}
  const life = {
    identity:{ owner:{ mid:bili.actor } }, policy:{ enabled:true, paused:false },
    read:() => structuredClone(state), now:() => clock,
    async tx(fn) {
      await Promise.resolve()
      const copy = structuredClone(state)
      const value = fn(copy)
      if (faults.commit) throw Error('write failed')
      state = copy
      return value
    },
    followupTransaction(fn) {
      return life.tx(s => fn(s, {
        prepare(route, text, draftId, at) {
          if (faults.prepare) return null
          s.pending.op = { channel:'reminisce', phase:'prepared', operationId:'op', route, at }
          return 'op'
        },
        begin(id) {
          if (faults.begin) return false
          s.pending[id].phase = 'dispatching'
          return true
        },
        finish(id, result) {
          if (result.status === 'unknown') s.pending[id].phase = 'uncertain'
          else delete s.pending[id]
        },
      }))
    },
  }
  const options = { life, ownerActor:'owner', zone:'America/Los_Angeles', verifiedQQAccounts:accounts,
    enableIntake:true, allowPreview:true, enableUnifiedCoordination:true }
  const host = createWhale01Host(options)
  const api = createWhale01Coordinator(options)
  return { life, options, accounts, faults, host, api, draft:host.preview(qq),
    set:time => { clock = time }, async reserve() {
      const result = await api.reserve(qq, host.preview(qq))
      assert.equal(result.status, 'reserved')
      return result.operationId
    } }
}

test('U01 必须显式启用并具备宿主事务扩展，普通入口保持不变', () => {
  const { options, host, api } = fixture()
  for (const value of [false, undefined, 1, 'true']) {
    assert.throws(() => createWhale01Coordinator({ ...options, enableUnifiedCoordination:value }), /未启用/)
  }
  assert.throws(() => createWhale01Coordinator({ ...options, life:{} }), /宿主/)
  assert.deepEqual(Object.keys(host).sort(), ['preview','receive','view'])
  assert.deepEqual(Object.keys(api).sort(), ['begin','reserve','settle'])
  assert.ok(Object.isFrozen(api))
})

test('U02 宿主拒绝、改写草稿、不同渠道均不产生半条占位', async () => {
  const { api, draft, faults, life } = fixture()
  const before = life.read()
  assert.equal((await api.reserve(qq, { ...draft, text:'不同内容' })).status, 'blocked')
  assert.equal((await api.reserve(bili, draft)).status, 'blocked')
  faults.prepare = true
  assert.equal((await api.reserve(qq, draft)).status, 'blocked')
  assert.deepEqual(life.read(), before)
})

test('U03 写入失败后两边同时回滚，重试只能结算一次', async () => {
  const { api, draft, faults, life, reserve } = fixture()
  const before = life.read()
  faults.commit = true
  await assert.rejects(api.reserve(qq, draft), /write failed/)
  assert.deepEqual(life.read(), before)
  faults.commit = false
  const op = await reserve()
  const prepared = life.read()
  faults.commit = true
  await assert.rejects(api.begin(qq, op), /write failed/)
  assert.deepEqual(life.read(), prepared)
  faults.commit = false
  assert.equal(await api.begin(qq, op), 'dispatching')
  const begun = life.read()
  faults.commit = true
  await assert.rejects(api.settle(bili, op, sent), /write failed/)
  assert.deepEqual(life.read(), begun)
  faults.commit = false
  assert.equal(await api.settle(bili, op, sent), 'sent')
  await assert.rejects(api.settle(qq, op, sent), /无待核对/)
  assert.equal(life.read().reminisce.items[0].askCount, 1)
})

test('U04 占位只允许原始发送身份开始，锁等待期间撤权也生效', async () => {
  const { reserve, api, life, accounts } = fixture()
  const op = await reserve()
  await assert.rejects(api.begin(other, op), /派发入口/)
  const start = api.begin(qq, op)
  accounts.delete(qq.actor)
  await assert.rejects(start, /未获授权/)
  assert.equal(life.read().pending[op].phase, 'prepared')
  assert.equal(await api.settle(bili, op, no), 'not-sent')
})

test('U05 预算、时区日期、时钟回退、宿主最终否决均阻止旧稿且释放双边占位', async () => {
  for (const change of [
    k => k.life.tx(s => { s.reminisce.history.push(due) }),
    k => k.set(Date.parse('2026-12-20T17:00Z')),
    k => k.set(due - 60_000),
    k => { k.faults.begin = true },
    k => k.life.tx(s => { s.settings.paused = true }),
  ]) {
    const k = fixture(), op = await k.reserve()
    await change(k)
    assert.equal(await k.api.begin(qq, op), 'blocked')
    assert.deepEqual(k.life.read().pending, {})
    assert.deepEqual(k.life.read().reminisce.pending, [])
  }
})

test('U06 旧接口和公开读取不能接管联动占位，未知结果必须等待核对', async () => {
  const { reserve, api, host, options, life } = fixture()
  const old = createWhale01Control({ ...options, enableCoordination:true })
  const op = await reserve()
  const [claim] = life.read().reminisce.pending
  assert.ok(claim.token && claim.token !== op)
  assert.deepEqual(Object.keys(host.view(bili).pending[0]).sort(), ['at','channel','id','revision'])
  await assert.rejects(old.settle(bili, claim.token, 'sent'), /统一协调器/)
  await api.begin(qq, op)
  assert.equal(await api.settle(qq, op, { status:'unknown' }), 'unknown')
  const reopened = createWhale01Coordinator(options)
  await assert.rejects(reopened.begin(qq, op), /已派发/)
  assert.equal(await reopened.settle(bili, op, sent), 'sent')
  assert.deepEqual(life.read().reminisce.history, [due])
})

test('U07 缺失或不一致的宿主占位拒绝单边派发和结算', async () => {
  for (const corrupt of [s => delete s.pending.op, s => { s.pending.op.route = 'bili-dm' },
    s => { s.pending.op.at++ }, s => { s.pending.op.operationId = 'another' }]) {
    const { reserve, api, life } = fixture()
    const op = await reserve()
    await life.tx(corrupt)
    const before = life.read()
    await assert.rejects(api.begin(qq, op), /无待核对/)
    await assert.rejects(api.settle(bili, op, no), /无待核对/)
    assert.deepEqual(life.read(), before)
  }
})

test('U08 等待事务时不可修改授权、草稿或回执对象来改变决定', async () => {
  const { api, draft, life } = fixture()
  const actor = { ...qq }
  const pending = api.reserve(actor, draft)
  actor.actor = other.actor
  draft.text = '被篡改'
  const { operationId } = await pending
  assert.equal(await api.begin(qq, operationId), 'dispatching')
  const receipt = { status:'unknown' }
  const settlement = api.settle(qq, operationId, receipt)
  Object.assign(receipt, sent)
  assert.equal(await settlement, 'unknown')
  assert.equal(life.read().pending[operationId].phase, 'uncertain')
})
