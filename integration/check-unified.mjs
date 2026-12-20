// C23. Run separately against a trusted offline R4 host. No platform client
// or sender is loaded. IPC carries only fixed status words, never a claim.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { on, once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'
import { createWhale01Coordinator } from 'dsh-reminisce/adapters/whale01/coordinator'

assert.ok(process.env.WHALE01_SOURCE, 'Set WHALE01_SOURCE to an offline dsh-bili-whale 1.1.0 R4 checkout.')
const root = resolve(process.env.WHALE01_SOURCE)
const pkg = path => JSON.parse(readFileSync(join(path, 'package.json'), 'utf8').replace(/^\uFEFF/, ''))
assert.equal(pkg(root).name, 'dsh-bili-whale')
assert.equal(pkg(root).version, '1.1.0')
assert.equal(pkg(process.cwd()).name, 'dsh-reminisce')

const bili = { channel:'bili-dm', actor:'sample-bili', verified:true, scope:'private', source:'direct' }
const qq = { ...bili, channel:'qq', actor:'sample-qq' }
const dm = { channel:'dm', scene:'private-reply', auto:true, target:bili.actor, text:'合成提醒' }
const start = Date.parse('2026-12-18T18:00:00Z')
const due = Date.parse('2026-12-19T23:01:00Z')
const later = due + 30 * 60000

async function prepare(home, at) {
  process.env.DSH_HOME = process.env.HOME = process.env.USERPROFILE = home
  delete process.env.BILI_WHALE_CONFIG
  delete process.env.BILI_WHALE_PERSONA
  const { createLifeStore } = await import(pathToFileURL(join(root, 'tools/lib/life-store.mjs')).href)
  const life = createLifeStore({
    dshHome:home, account:'example-test-bot', owner:bili.actor, now:()=>at,
    config:{ memoryChars:6000, recentEvents:20 },
  })
  assert.equal(typeof life.followupTransaction, 'function')
  const options = { life, zone:'America/Los_Angeles', verifiedQQAccounts:new Set([qq.actor]),
    enableIntake:true, allowPreview:true, policyOptions:{ cooldownMinutes:10 } }
  const host = createWhale01Host(options)
  const coordinator = createWhale01Coordinator({ ...options, enableUnifiedCoordination:true })
  return { life, host, coordinator }
}

function checkpoint(life, phase = 'empty') {
  const { pending, events, reminisce:data } = life.read()
  const count = phase === 'sent' ? 1 : 0
  const occupied = phase !== 'empty' && phase !== 'sent'
  assert.equal(events.some(e => e.kind === 'sent'), false)
  assert.equal(data.items.length, 1)
  assert.equal(data.items[0].askCount, count)
  assert.deepEqual(data.history, count ? [due] : [])
  assert.equal(Object.keys(data.receipts ?? {}).length, count)
  assert.equal(Object.keys(pending).length, occupied ? 1 : 0)
  assert.equal(data.pending.length, occupied && phase !== 'dm' ? 1 : 0)
  if (!occupied) return
  const [id] = Object.keys(pending)
  assert.ok(id && pending[id].operationId === id)
  if (phase === 'dm') {
    assert.equal(pending[id].channel, 'dm')
    assert.equal(pending[id].phase, 'prepared')
    assert.equal(pending[id].target, bili.actor)
    assert.equal(pending[id].auto, true)
  } else {
    assert.equal(pending[id].channel, 'reminisce')
    assert.equal(pending[id].route, qq.channel)
    assert.equal(pending[id].phase, phase)
    const [claim] = data.pending
    assert.ok(claim.operationId === id && claim.id === data.items[0].id)
    assert.equal(claim.revision, data.items[0].revision)
    assert.equal(claim.channel, qq.channel)
    assert.equal(claim.at, due)
  }
  return id
}

async function contend(role) {
  const { life, host, coordinator } = await prepare(process.env.DSH_HOME, due)
  checkpoint(life)
  const draft = host.preview(qq)
  assert.equal(draft.channel, qq.channel)
  assert.equal(life.check(dm).allow, true)
  const go = once(process, 'message')
  process.send('ready')
  assert.equal((await go)[0], 'go')
  const attempt = role === 'qq' ? coordinator.reserve(qq, draft) : life.reserve(dm)
  process.send('started')
  if (role === 'qq') {
    const result = await attempt
    if (result.status === 'blocked') {
      checkpoint(life, 'dm')
      return 'blocked'
    }
    assert.equal(result.status, 'reserved')
    assert.ok(result.operationId === checkpoint(life, 'prepared'))
  } else {
    let id
    try {
      id = await attempt
    } catch (error) {
      assert.match(error.message, /牵挂有待核对/)
      checkpoint(life, 'prepared')
      return 'blocked'
    }
    assert.ok(id === checkpoint(life, 'dm'))
  }
  return 'reserved'
}

async function recover(role) {
  const { life, host, coordinator } = await prepare(process.env.DSH_HOME, later)
  const id = checkpoint(life, role === 'unknown' ? 'dispatching' : 'uncertain')
  for (const caller of [qq, bili]) assert.equal(host.preview(caller), null)
  await assert.rejects(life.reserve(dm), { message:/牵挂有待核对/ })
  await assert.rejects(coordinator.begin(qq, id), { message:/操作已派发或状态未知/ })
  if (role === 'unknown') {
    assert.equal(await coordinator.settle(bili, id, { status:'unknown' }), 'unknown')
    assert.ok(checkpoint(life, 'uncertain') === id)
  } else {
    const receipt = { status:'sent', receipt:'synthetic-c23' }
    assert.equal(await coordinator.settle(bili, id, receipt), 'sent')
    await assert.rejects(coordinator.settle(qq, id, receipt), { message:/无待核对记录/ })
    checkpoint(life, 'sent')
  }
  return 'verified'
}

async function runGroup(home, roles, life) {
  const workers = []
  try {
    for (const role of roles) {
      const child = fork(fileURLToPath(import.meta.url), [role], {
        env:{ ...process.env, DSH_HOME:home }, execArgv:[], timeout:30000,
        stdio:['ignore', 'ignore', 'ignore', 'ipc'],
      })
      const messages = on(child, 'message', { close:['close'] })
      const closed = new Promise(resolve => child.once('close', resolve))
      workers.push({ child, closed, next:async () => (await messages.next()).value?.[0] })
    }
    assert.equal(new Set(workers.map(w => w.child.pid)).size, roles.length)
    if (life) {
      // Both requests were eligible before either contender started. Keep the
      // real writer lock until both have invoked their respective reserve().
      await Promise.all(workers.map(async w => assert.equal(await w.next(), 'ready')))
      await life.tx(async () => {
        for (const w of workers) w.child.send('go')
        await Promise.all(workers.map(async w => assert.equal(await w.next(), 'started')))
      })
    }
    return await Promise.all(workers.map(async w => {
      const result = await w.next()
      assert.equal(await w.closed, 0)
      return result
    }))
  } finally {
    await Promise.all(workers.map(async ({ child, closed }) => {
      if (child.exitCode === null && child.signalCode === null && child.pid) child.kill()
      await closed
    }))
  }
}

if (process.send && process.argv[2]) {
  const role = process.argv[2]
  assert.ok(process.env.DSH_HOME && ['qq', 'dm', 'unknown', 'confirm'].includes(role))
  const result = ['qq', 'dm'].includes(role) ? await contend(role) : await recover(role)
  process.send(result, () => process.disconnect())
} else {
  const home = mkdtempSync(join(tmpdir(), 'reminisce-c23-'))
  let stage = 'setup'
  try {
    const lock = readFileSync(join(root, 'tools/lib/process-lock.mjs'))
    console.log('OS', process.platform, 'Node', process.version, 'lock SHA256', createHash('sha256').update(lock).digest('hex'))
    const initial = await prepare(home, start)
    const event = await initial.life.ingestOwnerMessage({
      actor:bili.actor, channel:bili.channel, messageId:'synthetic-c23', text:'明天 15:00 问我画展怎么样',
    })
    assert.equal((await initial.host.receive(bili, event.id)).status, 'open')
    const { life, host, coordinator } = await prepare(home, due)
    const draft = host.preview(qq)
    assert.equal(draft.channel, qq.channel)
    stage = 'race'
    const roles = ['qq', 'dm']
    const results = await runGroup(home, roles, life)
    assert.deepEqual([...results].sort(), ['blocked', 'reserved'])
    const winner = roles[results.indexOf('reserved')]
    if (winner === 'dm') {
      stage = 'release-dm'
      const id = checkpoint(life, 'dm')
      assert.equal((await life.settle(id, { status:'not-sent', verified:true })).status, 'not-sent')
      checkpoint(life)
      assert.deepEqual(host.preview(qq), draft)
      const result = await coordinator.reserve(qq, draft)
      assert.equal(result.status, 'reserved')
      assert.ok(result.operationId === checkpoint(life, 'prepared'))
    }
    stage = 'begin'
    const id = checkpoint(life, 'prepared')
    assert.equal(await coordinator.begin(qq, id), 'dispatching')
    assert.ok(checkpoint(life, 'dispatching') === id)
    stage = 'unknown'
    assert.deepEqual(await runGroup(home, ['unknown']), ['verified'])
    assert.ok(checkpoint(life, 'uncertain') === id)
    const reopened = await prepare(home, later)
    assert.equal((await reopened.coordinator.reserve(qq, draft)).status, 'blocked')
    assert.ok(checkpoint(reopened.life, 'uncertain') === id)
    stage = 'confirm'
    assert.deepEqual(await runGroup(home, ['confirm']), ['verified'])
    checkpoint(reopened.life, 'sent')
    console.log('C23 PASS | contenders=2 reserved=1 blocked=1 winner=' + winner +
      ' restart=2 begin=1 unknown=1 sent=1 askCount=1 pending=0')
  } catch {
    // No host exceptions, private IDs, drafts or receipts in the probe log.
    console.error('C23 FAIL | stage=' + stage)
    process.exitCode = 1
  } finally {
    rmSync(home, { recursive:true, force:true, maxRetries:5, retryDelay:100 })
  }
}
