// Synthetic owner and clock. Separate coordinators share the store's transaction
// queue. The file fixture here only exercises sequential restart, never locking.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sandbox, qq, bili } from '../examples/mock.js'
import { fixturePort } from '../examples/port.js'
import { createCoordinator } from '../lib/coordinator.js'

const dueTime = '2026-12-19T23:01Z'
const blocked = { status: 'blocked' }
const options = { zone: 'America/Los_Angeles' }
function session(f, overrides = {}) {
  return createCoordinator(fixturePort(f.store), { ...options, ...overrides })
}
async function due(f, second = false) {
  await f.say(qq, '明天 15:00 问我画展怎么样')
  if (second) await f.say(bili, '明天 15:00 问我书展怎么样')
  f.set(dueTime)
  return f.api.preview(qq)
}

test('Q01 跨端及同端多个会话同时争抢，仅一份占位，竞争结算仅计一次', async () => {
  const f = sandbox()
  const draft = await due(f)
  const callers = [qq, bili, qq, bili]
  const attempts = await Promise.all(callers.map(p => session(f).reserve(p, f.api.preview(p))))
  const winners = attempts.filter(a => a.status === 'reserved')
  assert.equal(winners.length, 1)
  assert.equal(attempts.filter(a => a.status === 'blocked').length, 3)
  const [{ status, ...claim }] = winners
  assert.equal(claim.id, draft.id)
  assert.deepEqual(Object.keys(claim).sort(), ['at', 'channel', 'id', 'revision', 'token'])
  const { token: reservedToken, ...publicClaim } = claim
  assert.equal(typeof reservedToken, 'string')
  assert.deepEqual(f.api.view(bili).pending, [publicClaim])
  assert.equal(Object.hasOwn(f.api.view(bili).pending[0], 'token'), false)
  assert.equal(f.api.view(qq).items[0].askCount, 0)
  const results = await Promise.allSettled(callers.map(p => session(f).settle(p, claim.token, 'sent')))
  assert.equal(results.filter(r => r.value === 'sent').length, 1)
  assert.equal(results.filter(r => /无待核对/.test(r.reason?.message)).length, 3)
  assert.deepEqual(f.store.read().reminisce.history, [claim.at])
  assert.equal(f.api.view(qq).items[0].askCount, 1)
  assert.deepEqual(await session(f).reserve(qq, draft), blocked)
})

test('Q02 未返回回执即重启，未知状态跨天不释放，仍能从另一端核对', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'reminisce-offline-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  const f = sandbox(file)
  const draft = await due(f, true)
  const { token, at } = await session(f).reserve(qq, draft)
  const g = sandbox(file)
  g.set('2026-12-20T16:00Z')
  assert.equal(await session(g).settle(bili, token, 'unknown'), 'unknown')
  const h = sandbox(file)
  h.set('2026-12-20T16:00Z')
  assert.equal(h.api.preview(bili), null)
  assert.deepEqual(await session(h).reserve(qq, draft), blocked)
  assert.equal(Object.hasOwn(h.api.view(qq).pending[0], 'token'), false)
  assert.equal(h.store.read().reminisce.pending[0].token, token)
  assert.equal(await session(h).settle(bili, token, 'sent'), 'sent')
  assert.deepEqual(h.store.read().reminisce.history, [at])
  assert.match(h.api.preview(bili).text, /书展/)
})

test('Q03 事务内重验撤权、归属与身份，拒绝无授权结算', async () => {
  const f = sandbox()
  const draft = await due(f)
  const c = session(f)
  const revoke = f.store.tx(s => { delete s.bindings.qq })
  await assert.rejects(c.reserve(qq, draft), /未获授权/)
  await revoke
  assert.deepEqual(f.api.view(bili).pending, [])
  const { token } = await c.reserve(bili, f.api.preview(bili))
  for (const p of [qq, { ...bili, scope: 'group' }, { ...bili, verified: false }]) {
    await assert.rejects(c.settle(p, token, 'sent'), /未获授权/)
  }
  await f.store.tx(s => { s.ownerId = 'other' })
  await assert.rejects(c.settle(bili, token, 'sent'), /归属/)
  assert.equal(f.store.read().reminisce.pending.length, 1)
})

test('Q04 不接受篡改、错端、忙碌、冷却、预览关闭、勿扰及过期的旧稿', async () => {
  const f = sandbox()
  const draft = await due(f)
  const c = session(f)
  for (const patch of [{ text: '其他' }, { id: 'unknown' }, { revision: 2 }]) {
    assert.deepEqual(await c.reserve(qq, { ...draft, ...patch }), blocked)
  }
  assert.deepEqual(await c.reserve(bili, draft), blocked)
  await f.say(bili, '我在忙')
  f.advance(11)
  assert.deepEqual(await c.reserve(qq, draft), blocked)
  await f.say(bili, '忙完了')
  assert.deepEqual(await c.reserve(qq, draft), blocked)
  f.advance(10)
  await f.store.tx(s => { s.allowPreview = false })
  assert.deepEqual(await c.reserve(qq, draft), blocked)
  await f.store.tx(s => { s.allowPreview = true })
  assert.deepEqual(f.api.preview(qq), draft)
  for (const time of ['2026-12-20T06:00Z', '2026-12-20T23:00Z']) {
    f.set(time)
    assert.deepEqual(await c.reserve(qq, draft), blocked)
  }
  assert.deepEqual(f.api.view(bili).pending, [])
})

test('Q05 另一端抢先更正、同刻改期、暂停、解决、取消或遗忘均使旧稿失效', async () => {
  for (const text of ['更正为新主题', '改到今天 15:00 问我', '暂停', '完成了', '取消', '忘掉']) {
    const f = sandbox()
    const draft = await due(f)
    await f.say(bili, text)
    f.advance(15)
    assert.deepEqual(await session(f).reserve(qq, draft), blocked)
    assert.deepEqual(f.api.view(bili).pending, [])
  }
})

test('Q06 迟到回执只计原发送，不复活已删除或取消的事项，不改写新版本', async () => {
  for (const text of ['取消', '忘掉', '完成了', '暂停', '改到明天 16:00 问我', '更正为书展']) {
    const f = sandbox()
    const draft = await due(f)
    const { token, at } = await session(f).reserve(qq, draft)
    f.advance(5)
    await f.say(bili, text)
    const before = f.store.read().reminisce
    if (text === '忘掉') {
      assert.doesNotMatch(JSON.stringify(before), /画展/)
      assert.equal(Object.hasOwn(before.pending[0], 'id'), false)
      const [detached] = f.api.view(bili).pending
      assert.equal(Object.hasOwn(detached, 'id'), false)
      assert.equal(Object.hasOwn(detached, 'token'), false)
    }
    await session(f).settle(qq, token, 'sent')
    const after = f.store.read().reminisce
    assert.deepEqual(after.items, before.items)
    assert.deepEqual(after.history, [at])
    assert.equal(after.lastContact, before.lastContact)
    assert.deepEqual(after.pending, [])
  }
})

test('Q07 明确未发可重试，失效令牌或无效结果不能释放新占位', async () => {
  const f = sandbox()
  const draft = await due(f)
  const c = session(f)
  const first = await c.reserve(qq, draft)
  assert.equal(await c.settle(bili, first.token, 'not-sent'), 'not-sent')
  const second = await c.reserve(bili, f.api.preview(bili))
  assert.equal(second.status, 'reserved')
  assert.notEqual(first.token, second.token)
  await assert.rejects(c.settle(qq, first.token, 'sent'), /无待核对/)
  await assert.rejects(c.settle(qq, second.token, 'timeout'), /需要明确回执/)
  assert.equal(Object.hasOwn(f.api.view(qq).pending[0], 'token'), false)
  assert.equal(f.store.read().reminisce.pending[0].token, second.token)
  assert.deepEqual(f.store.read().reminisce.history, [])
})

test('Q08 模拟器和协调器共享占位、冷却、单项次数和每日预算', async () => {
  const limits = { dailyLimit: 2 }
  const f = sandbox(undefined, limits)
  await f.say(qq, '明天 15:00 问我摄影展')
  const draft = await due(f, true)
  const b = f.api.preview(bili)
  const c = session(f, limits)
  const claim = await c.reserve(qq, draft)
  assert.equal(await f.sim.send(bili, b), 'blocked')
  assert.equal(f.sim.calls.length, 0)
  await c.settle(qq, claim.token, 'sent')
  assert.equal(f.api.preview(bili), null)
  f.advance(10)
  const next = f.api.preview(bili)
  assert.notEqual(next.id, draft.id)
  assert.equal(await f.sim.send(bili, next, 'timeout'), 'unknown')
  assert.deepEqual(await c.reserve(bili, next), blocked)
  await c.settle(qq, f.sim.calls[0].token, 'sent')
  f.advance(10)
  assert.equal(f.api.preview(qq), null)
  assert.deepEqual(f.api.view(qq).items.map(i => i.askCount), [1, 1, 0])
})

test('Q09 占位和结算遇到写入失败都不虚报，待核对状态可恢复', async () => {
  const f = sandbox()
  const draft = await due(f)
  const tx = f.store.tx
  const fail = fn => tx(async state => { await fn(state); throw Error('disk full') })
  f.store.tx = fail
  await assert.rejects(f.sim.send(qq, draft), /disk full/)
  assert.equal(f.sim.calls.length, 0)
  assert.deepEqual(f.api.view(qq).pending, [])
  f.store.tx = tx
  const { token } = await session(f).reserve(qq, draft)
  f.store.tx = fail
  await assert.rejects(session(f).settle(qq, token, 'sent'), /disk full/)
  assert.equal(Object.hasOwn(f.api.view(qq).pending[0], 'token'), false)
  assert.equal(f.store.read().reminisce.pending[0].token, token)
  assert.deepEqual(f.store.read().reminisce.history, [])
  f.store.tx = tx
  assert.equal(await session(f).settle(bili, token, 'sent'), 'sent')
})

test('Q10 入队时复制参数，拿锁后按最新时钟和状态判断，返回值不引用存储', async () => {
  const f = sandbox()
  const draft = await due(f)
  const actor = { ...qq }
  const c = session(f)
  const delayed = c.reserve(actor, draft)
  f.advance(1440)
  assert.deepEqual(await delayed, blocked)
  f.set(dueTime)
  const ready = c.reserve(actor, draft)
  actor.verified = false
  draft.text = '其他'
  const claim = await ready
  assert.equal(claim.status, 'reserved')
  const originalToken = claim.token
  claim.token = 'changed'
  assert.equal(f.store.read().reminisce.pending[0].token, originalToken)
  assert.equal(Object.hasOwn(f.api.view(qq).pending[0], 'token'), false)
})
