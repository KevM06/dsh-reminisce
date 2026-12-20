// C-level integration: the real dsh-bili-whale lifeStore source + synthetic data.
// Set WHALE01_SOURCE to a local dsh-bili-whale source directory to run these tests.
// Nothing in this file reads or writes the production DSH_HOME.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { simulation } from '../lib/simulation.js'
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'
import { createPortFactory, rawQQText } from '../adapters/whale01/port.js'

const SOURCE = process.env.WHALE01_SOURCE
const SKIP = SOURCE ? false : 'WHALE01_SOURCE is not set to a dsh-bili-whale source checkout'
// Some host modules resolve their default home at import time.
if (SOURCE) {
  const original = process.env.DSH_HOME
  const isolated = mkdtempSync(join(tmpdir(), 'reminisce-import-'))
  process.env.DSH_HOME = isolated
  after(() => {
    if (original === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = original
    rmSync(isolated, { recursive:true, force:true })
  })
}
const { createLifeStore } = SOURCE
  ? await import(pathToFileURL(join(SOURCE, 'tools/lib/life-store.mjs')).href)
  : {}

const OWNER = 'fake-qq-owner-01'
const OTHER_OWNER = 'fake-qq-same-name-99'
const BILI_OWNER = 'fake-bili-owner-01'
const ACTOR = 'fictional-owner'
const ZONE = 'America/Los_Angeles'
const T0 = '2026-12-18T18:00:00Z'
const PLAN = '记住，改天一起去玩。'
const WHEN = '明天 15:00 问我画展怎么样'
const DUE = '2026-12-19T23:01:00Z'
const qq = {channel:'qq', actor:OWNER, verified:true, scope:'private', source:'direct'}
const bili = {...qq, channel:'bili-dm', actor:BILI_OWNER}
let sequence = 0

function kit(t, options = {}) {
  const home = mkdtempSync(join(tmpdir(), 'reminisce-whale01-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  let clock = Date.parse(options.start ?? T0)
  let fail = false
  const life = createLifeStore({
    dshHome: home, account: 'fake-self', owner: BILI_OWNER, ownerName: '虚构主人',
    config: { memoryChars: 6000, recentEvents: 20, ...(options.lifeConfig ?? {}) }, now: () => clock,
  })
  // Fault injection at the adapter's transaction boundary. The real store is
  // still used for every successful read/write; baseline T13 injects a failure
  // inside its transaction implementation as well.
  const realTx = life.tx
  life.tx = (fn, after, opts) => fail ? Promise.reject(Error('disk full')) : realTx(fn, after, opts)
  const verifiedQQAccounts = options.verifiedQQAccounts ?? new Set([OWNER])
  const bridgeOptions = {
    life, zone: ZONE, verifiedQQAccounts, enableIntake: options.enableIntake ?? true,
    allowPreview: options.allowPreview ?? true, ownerActor: ACTOR,
    policyOptions: {
      quiet: [22, 8], cooldownMinutes: 10, dailyLimit: 1, perLoopLimit: 1,
      ...(options.policyOptions ?? {}),
    },
  }
  const host = createWhale01Host(bridgeOptions)
  return {
    home, life, host, bridgeOptions, verifiedQQAccounts,
    now: () => clock,
    set: iso => { clock = Date.parse(iso) },
    advance: minutes => { clock += minutes * 60000 },
    setWriteFailure: value => { fail = value === true },
  }
}

async function postQQ(k, text, { owner = OWNER, messageId = `qq-${++sequence}`, source = 'astrbot-qq-shared-memory' } = {}) {
  const data = {
    syncOrigin: 'qq-channel', source, channel: 'qq', channelRole: 'shared_owner_channel',
    accountRole: 'owner', ownerAccount: owner, senderId: owner, selfId: 'fake-self',
    role: 'user', messageId, canonical: true,
  }
  return k.life.record('observed', {
    text: `【QQ频道｜老板（主号）对鱼仔说】${text}`, target: `qq:${owner}`,
    origin: 'qq-channel', actor: owner, data,
  }, `qq-channel:${owner}:${messageId}:user`)
}
async function sayQQ(k, text, options = {}) {
  const event = await postQQ(k, text, options)
  return { event, result: await k.host.receive({...qq, actor:options.owner ?? OWNER}, event.id, options.annotations ?? {}) }
}
async function sayBili(k, text, annotations = {}) {
  const messageId = `dm-${++sequence}`
  const event = await k.life.ingestOwnerMessage({ channel: 'bili-dm', actor: BILI_OWNER, messageId, text })
  return { event, result: await k.host.receive(bili, event.id, annotations) }
}
async function due(k) {
  const { result } = await sayBili(k, WHEN)
  k.set(DUE)
  return result
}
// The simulator is test-only. Neither the port nor the simulator is exported by the host.
function simOf(k) {
  const {bind, settings} = createPortFactory(k.bridgeOptions)
  const q = simulation(bind(qq).port, settings)
  const b = simulation(bind(bili).port, settings)
  return {
    send: (caller, ...args) => (caller.channel === 'qq' ? q : b).send(caller, ...args),
    confirm: q.confirm,
    get calls() { return [...q.calls, ...b.calls] },
  }
}

test('C01 QQ 写入，B 站读取；B 站补日期仍是同一条第 2 版', { skip: SKIP }, async t => {
  const k = kit(t)
  const a = await sayQQ(k, PLAN)
  assert.equal(a.result.status, 'open')
  const readB = k.host.view(bili)
  assert.equal(readB.items.length, 1)
  assert.equal(readB.items[0].id, a.result.id)
  assert.equal(readB.items[0].topic, '改天一起去玩')
  const b = await sayBili(k, '就这个周六吧')
  assert.equal(b.result.id, a.result.id)
  assert.equal(b.result.revision, 2)
  const readQ = k.host.view(qq)
  assert.equal(readQ.items[0].date, '2026-12-19')
  assert.equal(readQ.items[0].notBefore, null)
})

test('C02 B 站更正主题，QQ 读取最新版本', { skip: SKIP }, async t => {
  const k = kit(t)
  const a = await sayQQ(k, PLAN)
  k.advance(1)
  await sayBili(k, '就这个周六吧')
  k.advance(1)
  const edit = await sayBili(k, '更正为一起看展')
  assert.equal(edit.result.id, a.result.id)
  assert.equal(edit.result.revision, 3)
  const latest = k.host.view(qq).items[0]
  assert.equal(latest.topic, '一起看展')
  assert.equal(latest.revision, 3)
  assert.equal(latest.date, '2026-12-19')
})

test('C03 重启为新的 Node 进程后，QQ 仍能读取 B 站写入的事项', { skip: SKIP }, async t => {
  const k = kit(t)
  const a = await sayBili(k, PLAN)
  const helper = fileURLToPath(new URL('./helpers/whale01-read.mjs', import.meta.url))
  const raw = execFileSync(process.execPath, [helper, k.home, SOURCE, BILI_OWNER, ACTOR, 'qq'], {
    encoding: 'utf8', timeout: 30000,
    env: { ...process.env, DSH_HOME: k.home, WHALE01_SOURCE: SOURCE, WHALE01_QQ_OWNER: OWNER },
  })
  const child = JSON.parse(raw.trim().split(/\r?\n/).at(-1))
  assert.notEqual(child.pid, process.pid)
  assert.deepEqual(child.items, [{ id: a.result.id, topic: '改天一起去玩', revision: 1, status: 'open' }])
})

test('C04 同名但未绑定的 QQ 账号和非主人 B 站发送者不能读写共同事项', { skip: SKIP }, async t => {
  const k = kit(t)
  const a = await sayQQ(k, PLAN)
  await assert.rejects(sayQQ(k, '取消', { owner: OTHER_OWNER }), /未获授权的私人入口/)
  await assert.rejects(
    k.life.ingestOwnerMessage({ channel: 'bili-dm', actor: OTHER_OWNER, messageId: 'bad-dm', text: '取消' }),
    /主人身份或消息 ID 无效/,
  )
  const item = k.host.view(qq).items[0]
  assert.equal(item.id, a.result.id)
  assert.equal(item.status, 'open')
  assert.equal(k.life.read().reminisce.items.length, 1)
})

test('C05 主人和鱼仔的称呼可独立更正，第三人陈述不覆盖', { skip: SKIP }, async t => {
  const k = kit(t)
  await sayQQ(k, '以后叫我小岚')
  await sayQQ(k, '以后你叫小鲸')
  await sayQQ(k, '我朋友叫小岚')
  k.advance(1)
  await sayBili(k, '以后叫我阿澄')
  assert.deepEqual(k.host.view(qq).names, { owner: '阿澄', fish: '小鲸' })
  assert.deepEqual(k.host.view(bili).names, { owner: '阿澄', fish: '小鲸' })
})

test('C06 两个平台同时触发只产生一次发送资格', { skip: SKIP }, async t => {
  const k = kit(t)
  await due(k)
  const q = k.host.preview(qq)
  const b = k.host.preview(bili)
  assert.ok(q)
  assert.ok(b)
  assert.equal(q.channel, 'qq')
  assert.equal(b.channel, 'bili-dm')
  assert.equal(k.host.view(qq).items[0].askCount, 0)
  const sim = simOf(k)
  const outcomes = await Promise.all([
    sim.send(qq, q),
    sim.send(bili, b),
  ])
  assert.deepEqual(outcomes.slice().sort(), ['blocked', 'sent'])
  assert.equal(sim.calls.length, 1)
  assert.equal(k.host.view(qq).items[0].askCount, 1)
})

test('C07 主人在另一端取消后，旧草稿与旧版本都不能发送', { skip: SKIP }, async t => {
  const k = kit(t)
  const a = await due(k)
  const old = k.host.preview(qq)
  assert.ok(old)
  const cancelled = await sayBili(k, '这周不去了')
  assert.equal(cancelled.result.status, 'cancelled')
  assert.equal(cancelled.result.revision, a.revision + 1)
  k.advance(15)
  const sim = simOf(k)
  assert.equal(await sim.send(qq, old), 'blocked')
  assert.equal(sim.calls.length, 0)
  assert.equal(k.life.read().reminisce.items[0].status, 'cancelled')
  for (const channel of [qq, bili]) assert.equal(k.host.view(channel).items.length, 0)
})

test('C08 主人暂停后，新实例读取同一检查点仍为暂停且不能生成草稿', { skip: SKIP }, async t => {
  const k = kit(t)
  const a = await due(k)
  const paused = await sayQQ(k, '先别问，等我自己说')
  assert.equal(paused.result.status, 'paused')
  k.advance(60)
  const reopened = createLifeStore({
    dshHome: k.home, account: 'fake-self', owner: BILI_OWNER, ownerName: '虚构主人',
    config: { memoryChars: 6000, recentEvents: 20 }, now: () => k.now(),
  })
  const host = createWhale01Host({
    life: reopened, zone: ZONE, verifiedQQAccounts: [OWNER], enableIntake: true,
    allowPreview: true, ownerActor: ACTOR,
  })
  assert.equal(host.view(qq).items[0].id, a.id)
  assert.equal(host.view(qq).items[0].status, 'paused')
  assert.equal(host.preview(qq), null)
  assert.equal(host.preview(bili), null)
})

test('C09 主人要求忘掉后，牵挂状态、预览和旧稿均不再保留该事项', { skip: SKIP }, async t => {
  const k = kit(t)
  const a = await due(k)
  await sayQQ(k, '记住，改天去书店')
  k.advance(15)
  const old = k.host.preview(qq)
  assert.ok(old)
  const forget = await sayBili(k, '把这件事忘掉', { targetId: a.id })
  assert.equal(forget.result.status, 'forgotten')
  for (const channel of [qq, bili]) {
    assert.deepEqual(k.host.view(channel).items.map(item => item.topic), ['改天去书店'])
  }
  assert.doesNotMatch(JSON.stringify(k.life.read().reminisce), /画展/)
  const sim = simOf(k)
  assert.equal(await sim.send(qq, old), 'blocked')
  assert.equal(sim.calls.length, 0)
  assert.equal(k.host.preview(qq), null)
})

test('C10 发送超时后跨平台不补发，人工确认回执后才计一次', { skip: SKIP }, async t => {
  const k = kit(t)
  await due(k)
  const draft = k.host.preview(qq)
  const sim = simOf(k)
  assert.equal(await sim.send(qq, draft, 'timeout'), 'unknown')
  assert.equal(sim.calls.length, 1)
  assert.equal(k.host.preview(bili), null)
  const reservedToken = sim.calls[0].token
  const [pending] = k.host.view(bili).pending
  assert.equal(pending.channel, 'qq')
  assert.equal(Object.hasOwn(pending, 'token'), false)
  k.advance(1440)
  assert.equal(k.host.preview(qq), null)
  assert.equal(k.host.preview(bili), null)
  await sim.confirm(reservedToken, 'sent')
  assert.equal(k.host.view(qq).items[0].askCount, 1)
  assert.equal(sim.calls.length, 1)
})

test('C11 在 lifeStore 事务入口注入写入失败：不回复成功，也不留下幽灵事项', { skip: SKIP }, async t => {
  const k = kit(t)
  const event = await postQQ(k, PLAN)
  k.setWriteFailure(true)
  await assert.rejects(k.host.receive(qq, event.id), /disk full/)
  k.setWriteFailure(false)
  assert.equal(k.host.view(qq).items.length, 0)
  assert.equal(k.life.read().reminisce?.items?.length ?? 0, 0)
  const retried = await k.host.receive(qq, event.id)
  assert.equal(retried.status, 'open')
  assert.equal(k.host.view(bili).items.length, 1)
})

test('C12 牵挂不重复记录同一约定；同一宿主事件重放为 duplicate', { skip: SKIP }, async t => {
  const k = kit(t)
  const event = await postQQ(k, PLAN)
  const before = k.life.read().events.length
  const first = await k.host.receive(qq, event.id)
  assert.equal(first.status, 'open')
  assert.equal(k.life.read().events.length, before)
  assert.equal(k.life.read().events.filter(e => e.data?.messageId === event.data.messageId).length, 1)
  const second = await k.host.receive(qq, event.id)
  assert.equal(second.status, 'duplicate')
  assert.equal(k.life.read().events.length, before)
  assert.equal(k.life.read().reminisce.items.length, 1)
})

test('C13 两个相似事项不会合并，模糊结果先澄清，明确目标只结束指定事项', { skip: SKIP }, async t => {
  const k = kit(t)
  const a = await sayQQ(k, '记住，周一面试')
  const b = await sayBili(k, '记住，周二面试')
  assert.notEqual(a.result.id, b.result.id)
  assert.equal(k.host.view(qq).items.length, 2)
  assert.equal((await sayQQ(k, '过了')).result.status, 'clarify')
  assert.equal(k.host.view(bili).items.length, 2)
  const resolved = await sayQQ(k, '过了', { annotations: { targetId: b.result.id } })
  assert.equal(resolved.result.status, 'resolved')
  assert.deepEqual(k.host.view(qq).items.map(item => item.id), [a.result.id])
})

test('C14 洛杉矶夏令时缺失/重复时刻被澄清，正常改期按当地时区换算', { skip: SKIP }, async t => {
  const k = kit(t)
  k.set('2026-03-08T07:58:00Z')
  assert.equal((await sayQQ(k, '明天 02:30 问我日出')).result.status, 'clarify')
  assert.equal((await sayBili(k, '明天 10:00 问我展览')).result.status, 'open')
  assert.equal(k.host.view(qq).items[0].notBefore, Date.parse('2026-03-08T17:00:00Z'))
  assert.equal((await sayQQ(k, '2026-11-01 01:30 问我画展')).result.status, 'clarify')
  assert.equal((await sayQQ(k, '2026-02-30 11:30 问我画展')).result.status, 'clarify')
})

test('C15 权限映射默认关闭；撤销 QQ 绑定后该入口立即拒绝，B 站主绑定仍独立有效', { skip: SKIP }, async t => {
  const closed = kit(t, { enableIntake: false })
  assert.throws(() => closed.host.view(qq), /未获授权的私人入口/)
  assert.throws(() => closed.host.preview(qq), /未获授权的私人入口/)

  const silent = kit(t, { allowPreview: false })
  await due(silent)
  assert.equal(silent.host.view(qq).items.length, 1)
  assert.equal(silent.host.preview(qq), null)
  assert.equal(silent.host.preview(bili), null)

  const k = kit(t)
  const a = await sayQQ(k, PLAN)
  k.verifiedQQAccounts.delete(OWNER)
  assert.throws(() => k.host.view(qq), /未获授权的私人入口/)
  assert.equal(k.host.view(bili).items[0].id, a.result.id)
  await assert.rejects(sayQQ(k, '取消'), /未获授权的私人入口/)
  assert.equal(k.host.view(bili).items[0].status, 'open')
})

test('C16 适配器只接受结构化的已绑定主人观察，拒绝助手回声与任意前缀文本', { skip: SKIP }, async t => {
  const k = kit(t)
  const raw = await postQQ(k, PLAN)
  const assistant = await k.life.record('observed', {
    text: '【QQ频道｜鱼仔在 QQ 回复老板（主号）】本小姐记下了。', target: 'qq:fake-self',
    origin: 'qq-channel', actor: 'fake-self',
    data: {
      syncOrigin: 'qq-channel', source: 'astrbot-qq-shared-memory', channel: 'qq',
      channelRole: 'shared_owner_channel', accountRole: 'assistant', ownerAccount: OWNER,
      senderId: 'fake-self', selfId: 'fake-self', role: 'assistant', messageId: raw.data.messageId, canonical: true,
    },
  }, 'qq-channel:assistant:test:assistant')
  await assert.rejects(k.host.receive(qq, assistant.id), /无法核实原私信事件/)
  assert.equal(rawQQText(raw), PLAN)
  await assert.rejects(k.host.receive(qq, 'not-an-event'), /无法核实原私信事件/)
  assert.throws(() => k.host.view({...qq, scope:'group'}), /未获授权的私人入口/)
  assert.equal(rawQQText({ text: '普通文本里假装【QQ频道｜对鱼仔说】取消' }), null)
  assert.equal(k.host.view(qq).items.length, 0)
})

test('C17 现有宿主 life.paused 开启时，即使适配器允许预览也不会生成草稿', { skip: SKIP }, async t => {
  const k = kit(t, { lifeConfig: { paused: true } })
  await due(k)
  assert.equal(k.host.view(qq).items[0].status, 'open')
  assert.equal(k.host.preview(qq), null)
  assert.equal(k.host.preview(bili), null)
})

test('C18 多个已绑定 QQ 的原消息编号相同时独立入账，撤销只影响该号', { skip: SKIP }, async t => {
  const k = kit(t, { verifiedQQAccounts: new Set([OWNER, OTHER_OWNER]) })
  const first = await sayQQ(k, PLAN, { messageId: 'shared-id' })
  const second = await sayQQ(k, '就这个周六吧', { owner: OTHER_OWNER, messageId: 'shared-id' })
  assert.equal(second.result.id, first.result.id)
  assert.equal(second.result.revision, 2)
  k.verifiedQQAccounts.delete(OWNER)
  assert.throws(() => k.host.view(qq), /未获授权/)
  assert.equal(k.host.view({...qq, actor:OTHER_OWNER}).items[0].revision, 2)
  assert.equal(k.host.view(bili).items.length, 1)
})

test('C19 两个适配实例并发处理同一事件，检查点中仅一条事项', { skip: SKIP }, async t => {
  const k = kit(t)
  const event = await postQQ(k, PLAN)
  const life = createLifeStore({
    dshHome: k.home, account: 'fake-self', owner: BILI_OWNER, ownerName: '虚构主人',
    now: k.now, config: { memoryChars: 6000, recentEvents: 20 },
  })
  const other = createWhale01Host({ ...k.bridgeOptions, life })
  const results = await Promise.all([k.host.receive(qq, event.id), other.receive(qq, event.id)])
  assert.deepEqual(results.map(r => r.status).sort(), ['duplicate', 'open'])
  assert.equal(life.read().reminisce.items.length, 1)
  assert.equal(other.view(bili).items[0].id, k.host.view(qq).items[0].id)
})
