// C21 is a separate offline check. Set WHALE01_SOURCE and run from the repo root.
// Two contenders and a fresh recovery process share only a synthetic test store.
// No sender is loaded. Only synthetic drafts and status codes cross the IPC pipe.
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

async function prepare(home, at) {
  process.env.DSH_HOME = home
  const { createLifeStore } = await import(pathToFileURL(join(root, 'tools/lib/life-store.mjs')).href)
  const life = createLifeStore({
    dshHome:home, account:'example-test-bot', owner:bili.actor, now:()=>at,
    config:{ memoryChars:6000, recentEvents:20 },
  })
  const options = { life, zone:'America/Los_Angeles', verifiedQQAccounts:new Set([qq.actor]),
    enableIntake:true, allowPreview:true }
  const host = createWhale01Host(options)
  const control = createWhale01Control({ ...options, enableCoordination:true })
  return { life, host, control }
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

async function recover() {
  // Stay inside the original opportunity and outside the default cooldown.
  const { host, control, life } = await prepare(process.env.DSH_HOME, due + 30 * 60000)
  const { drafts, winner } = await barrier()
  const claim = checkpoint(life, 0)
  assert.ok(claim.channel === callers[winner].channel && claim.at === due)
  for (const caller of callers) {
    const view = host.view(caller)
    assert.equal(view.pending.length, 1)
    assert.deepEqual(Object.keys(view.pending[0]).sort(), ['at', 'channel', 'id', 'revision'])
    assert.equal(JSON.stringify(view).includes(claim.token), false)
  }
  async function checkBlocked() {
    for (const [i, caller] of callers.entries()) {
      assert.equal(host.preview(caller), null)
      assert.equal((await control.reserve(caller, drafts[i])).status, 'blocked')
    }
  }
  await checkBlocked()
  const other = callers[1 - winner]
  assert.equal(await control.settle(other, claim.token, 'sent'), 'sent')
  await assert.rejects(control.settle(callers[winner], claim.token, 'sent'), /无待核对记录/)
  await checkBlocked()
  checkpoint(life, 1)
  return { status:'verified' }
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
    stage = 'unknown'
    const reopened = await prepare(home, due)
    const claim = checkpoint(reopened.life, 0)
    assert.ok(claim.channel === callers[winner].channel && claim.id === id && claim.revision === revision)
    assert.equal(await reopened.control.settle(callers[winner], claim.token, 'unknown'), 'unknown')
    assert.ok(checkpoint(reopened.life, 0).token === claim.token)
    stage = 'recovery'
    const [verified] = await runGroup(home, ['--recover'], { drafts:results.map(r=>r.draft), winner })
    assert.equal(verified.status, 'verified')
    checkpoint(reopened.life, 1)
    console.log('C21 PASS | contenders=2 reserved=1 blocked=1 restart=1 unknown=1 sent=1 askCount=1 pending=0')
  } catch {
    // Never include a receipt, a draft or a host exception in the probe log.
    console.error('C21 FAIL | stage=' + stage)
    process.exitCode = 1
  } finally {
    rmSync(home, { recursive:true, force:true, maxRetries:5, retryDelay:100 })
  }
}
