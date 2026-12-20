// C21 is a separate offline check. Set WHALE01_SOURCE and run from the repo root.
// Two contenders and a fresh recovery process share only a synthetic test store.
// No sender is loaded. Never send a raw reservation token over IPC or log it.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'
import { createWhale01Control } from 'dsh-reminisce/adapters/whale01/control'

const source = process.env.WHALE01_SOURCE
assert.ok(source, 'Set WHALE01_SOURCE to a trusted offline dsh-bili-whale 1.1.0 checkout.')
const root = resolve(source)
const pkg = path => JSON.parse(readFileSync(join(path, 'package.json'), 'utf8').replace(/^\uFEFF/, ''))
assert.equal(pkg(root).name, 'dsh-bili-whale')
assert.equal(pkg(root).version, '1.1.0')
assert.equal(pkg(process.cwd()).name, 'dsh-reminisce')

const bili = { channel:'bili-dm', actor:'sample-bili', verified:true, scope:'private', source:'direct' }
const qq = { ...bili, channel:'qq', actor:'sample-qq' }
const callers = [qq, bili]
const start = Date.parse('2026-12-18T18:00:00Z')
const due = Date.parse('2026-12-19T23:01:00Z')

const minute = 60000
const cooldownMinutes = 10
const fingerprint = token => createHash('sha256').update(token).digest('hex')

async function prepare(home, at) {
  let clock = at
  process.env.DSH_HOME = home
  const { createLifeStore } = await import(pathToFileURL(join(root, 'tools/lib/life-store.mjs')).href)
  const life = createLifeStore({
    dshHome:home, account:'example-test-bot', owner:bili.actor, now:()=>clock,
    config:{ memoryChars:6000, recentEvents:20 },
  })
  const options = { life, zone:'America/Los_Angeles', verifiedQQAccounts:new Set([qq.actor]),
    enableIntake:true, allowPreview:true, policyOptions:{ cooldownMinutes } }
  const host = createWhale01Host(options)
  const control = createWhale01Control({ ...options, enableCoordination:true })
  return { life, host, control, advancePastCooldown() { clock += (cooldownMinutes + 1) * minute } }
}

function checkpoint(life, count) {
  const data = life.read().reminisce
  assert.equal(data.items.length, 1)
  assert.equal(data.items[0].askCount, count)
  assert.equal(data.history.length, count)
  assert.equal(data.pending.length, 1 - count)
  if (count) assert.equal(data.history[0], due)
  return data.pending[0]
}

async function barrier() {
  const next = once(process, 'message')
  process.send({ ready:true })
  const [message] = await next
  return message
}

async function contend(caller) {
  const { host, control, life } = await prepare(process.env.DSH_HOME, due)
  const draft = host.preview(caller)
  assert.equal(draft.channel, caller.channel)
  const { id, revision } = await barrier()
  assert.ok(draft.id === id && draft.revision === revision)
  const result = await control.reserve(caller, draft)
  if (result.status === 'reserved') {
    const claim = checkpoint(life, 0)
    assert.ok(result.token && result.token === claim.token)
    assert.ok(result.channel === caller.channel && result.id === id && result.revision === revision)
  } else {
    assert.equal(result.status, 'blocked')
    assert.ok(!Object.hasOwn(result, 'token'))
  }
  return { status:result.status, draft }
}

// F001: each channel reads its ordinary view and all four list variants.
// Repeat with distinct event IDs after restart so deduplication cannot hide a leak.
async function checkPublicReads({ life, host }, claim) {
  const commands = ['查看牵挂', '牵挂列表', '还有什么待办', '查看待办']
  const { id, revision, at, channel } = claim
  let reads = 0
  function check(result) {
    assert.equal(Object.hasOwn(result, 'token'), false)
    assert.equal(JSON.stringify(result).includes(claim.token), false)
    assert.deepEqual(result.pending, [{ id, revision, at, channel }])
    assert.equal(result.items.length, 1)
    assert.equal(result.items[0].id, id)
    assert.equal(result.items[0].revision, revision)
    assert.deepEqual(result.names, {})
    assert.equal(result.busy, false)
    reads++
  }
  for (const caller of callers) {
    check(host.view(caller))
    const { actor } = caller
    for (const [i, text] of commands.entries()) {
      const messageId = 'list-' + actor + '-' + life.now() + '-' + i
      const event = caller === bili
        ? await life.ingestOwnerMessage({ actor, channel:caller.channel, messageId, text })
        : await life.record('observed', {
          actor, target:'qq:' + actor, origin:'qq-channel', text:'【QQ频道｜测试用户对鱼仔说】' + text,
          data:{ canonical:true, source:'astrbot-qq-shared-memory', syncOrigin:'qq-channel',
            channel:'qq', channelRole:'shared_owner_channel', accountRole:'owner', role:'user',
            ownerAccount:actor, senderId:actor, selfId:'example-test-bot', messageId, visibility:'private' },
        }, 'qq-channel:' + actor + ':' + messageId + ':user')
      const result = await host.receive(caller, event.id)
      assert.equal(result.status, 'list')
      check(result)
    }
  }
  assert.equal(reads, 10)
  assert.equal(life.read().reminisce.lastContact, life.now())
  assert.ok(checkpoint(life, 0).token === claim.token)
  return reads
}

async function recover() {
  const reopened = await prepare(process.env.DSH_HOME, due + 30 * minute)
  const { host, control, life } = reopened
  const { drafts, winner, tokenHash } = await barrier()
  const claim = checkpoint(life, 0)
  assert.ok(claim.channel === callers[winner].channel && claim.at === due)
  assert.ok(fingerprint(claim.token) === tokenHash)
  async function checkBlocked() {
    for (const [i, caller] of callers.entries()) {
      assert.equal(host.preview(caller), null)
      assert.deepEqual(await control.reserve(caller, drafts[i]), { status:'blocked' })
    }
  }
  await checkBlocked()
  const reads = await checkPublicReads(reopened, claim)
  // List commands count as contact. Let that cooldown expire before testing
  // that the unresolved reservation still blocks both eligible drafts.
  reopened.advancePastCooldown()
  assert.ok(life.now() - life.read().reminisce.lastContact > cooldownMinutes * minute)
  await checkBlocked()
  const other = callers[1 - winner]
  assert.equal(await control.settle(other, claim.token, 'sent'), 'sent')
  await assert.rejects(control.settle(callers[winner], claim.token, 'sent'), /无待核对记录/)
  await checkBlocked()
  checkpoint(life, 1)
  for (const caller of callers) {
    const view = host.view(caller)
    assert.deepEqual(view.pending, [])
    assert.equal(view.items[0].askCount, 1)
  }
  return { status:'verified', reads }
}

async function runGroup(home, roles, payload) {
  const workers = []
  let ready = 0
  try {
    const results = await Promise.all(roles.map(role => new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), [role], {
        env:{ ...process.env, DSH_HOME:home }, execArgv:[], timeout:30000,
        stdio:['ignore', 'ignore', 'ignore', 'ipc'],
      })
      workers.push(child)
      let result, announced = false
      child.on('error', reject)
      child.on('message', message => {
        if (message.ready && !announced) {
          announced = true
          if (++ready === roles.length) {
            for (const worker of workers) worker.send(payload)
          }
        }
        if (message.status) result = message
      })
      child.on('exit', code => {
        if (code === 0 && announced && result) resolve(result)
        else reject(new Error('C21 worker failed or timed out'))
      })
    })))
    assert.equal(new Set(workers.map(w=>w.pid)).size, roles.length)
    return results
  } finally {
    await Promise.all(workers.map(async worker => {
      if (worker.exitCode !== null || worker.signalCode !== null || !worker.pid) return
      const done = once(worker, 'exit')
      worker.kill()
      await done
    }))
  }
}

if (process.send && process.argv[2]) {
  const role = process.argv[2]
  assert.ok(process.env.DSH_HOME && ['--recover', 'qq', 'bili-dm'].includes(role))
  const result = role === '--recover' ? await recover() : await contend(callers.find(c=>c.channel === role))
  process.send(result, () => process.disconnect())
} else {
  const home = mkdtempSync(join(tmpdir(), 'reminisce-c21-'))
  let stage = 'setup'
  try {
    const lock = readFileSync(join(root, 'tools/lib/process-lock.mjs'))
    console.log('OS', process.platform, 'Node', process.version, 'lock SHA256', createHash('sha256').update(lock).digest('hex'))
    const { life, host } = await prepare(home, start)
    const event = await life.ingestOwnerMessage({
      actor:bili.actor, channel:bili.channel, messageId:'synthetic-01', text:'明天 15:00 问我画展怎么样',
    })
    const { id, revision, status } = await host.receive(bili, event.id)
    assert.equal(status, 'open')
    stage = 'race'
    const results = await runGroup(home, callers.map(c=>c.channel), { id, revision })
    const statuses = results.map(r=>r.status)
    assert.deepEqual([...statuses].sort(), ['blocked', 'reserved'])
    const winner = statuses.indexOf('reserved')
    stage = 'public-reads'
    const reopened = await prepare(home, due)
    const claim = checkpoint(reopened.life, 0)
    assert.ok(claim.channel === callers[winner].channel && claim.id === id && claim.revision === revision)
    const reads = await checkPublicReads(reopened, claim)
    stage = 'unknown'
    assert.equal(await reopened.control.settle(callers[winner], claim.token, 'unknown'), 'unknown')
    assert.ok(checkpoint(reopened.life, 0).token === claim.token)
    stage = 'recovery'
    const [verified] = await runGroup(home, ['--recover'], {
      drafts:results.map(r=>r.draft), winner, tokenHash:fingerprint(claim.token),
    })
    assert.equal(verified.status, 'verified')
    assert.equal(reads + verified.reads, 20)
    checkpoint(reopened.life, 1)
    console.log('F001 PASS | beforeRestart=' + reads + ' afterRestart=' + verified.reads)
    console.log('C21 PASS | contenders=2 reserved=1 blocked=1 restart=1 unknown=1 sent=1 askCount=1 pending=0')
  } catch {
    // Never include a receipt, a draft or a host exception in the probe log.
    console.error('C21 FAIL | stage=' + stage)
    process.exitCode = 1
  } finally {
    rmSync(home, { recursive:true, force:true, maxRetries:5, retryDelay:100 })
  }
}
