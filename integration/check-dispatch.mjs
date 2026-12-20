// C24 requires a trusted, patched offline 1.1.0 host. No transport is loaded.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'
import { createWhale01Control } from 'dsh-reminisce/adapters/whale01/control'
import { createWhale01Coordinator } from 'dsh-reminisce/adapters/whale01/coordinator'

assert.ok(process.env.WHALE01_SOURCE, 'Set WHALE01_SOURCE to the patched offline host copy.')
const root = resolve(process.env.WHALE01_SOURCE)
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, ''))
assert.equal(pkg.name, 'dsh-bili-whale')
assert.equal(pkg.version, '1.1.0')
const bili = { channel:'bili-dm', actor:'202', verified:true, scope:'private', source:'direct' }
const qq = { ...bili, channel:'qq', actor:'sample-qq' }
const dm = { channel:'dm', scene:'private-reply', target:bili.actor, text:'合成回应' }
const notSent = { status:'not-sent', verified:true }
const sent = { status:'sent', receipt:'synthetic-late' }
const due = Date.parse('2026-12-19T23:01:00Z')
const home = mkdtempSync(join(tmpdir(), 'reminisce-c24-'))
process.env.DSH_HOME = process.env.HOME = process.env.USERPROFILE = home
delete process.env.BILI_WHALE_CONFIG
delete process.env.BILI_WHALE_PERSONA
let stage = 'setup'

function paired(life, operationId, phase) {
  const { reminisce, pending } = life.read()
  assert.equal(reminisce.pending.length, 1)
  assert.equal(Object.keys(pending).length, 1)
  const [claim] = reminisce.pending
  assert.ok(claim.operationId === operationId && claim.token && claim.token !== operationId)
  assert.equal(pending[operationId].channel, 'reminisce')
  assert.equal(pending[operationId].phase, phase)
  assert.deepEqual(reminisce.history, [])
  assert.equal(reminisce.items[0].askCount, 0)
  return claim
}

function clear(life, history = []) {
  const { reminisce, pending, events } = life.read()
  assert.deepEqual(reminisce.pending, [])
  assert.deepEqual(pending, {})
  assert.deepEqual(reminisce.history, history)
  assert.ok(reminisce.items.every(item => item.askCount === 0))
  assert.equal(events.filter(e => e.kind === 'sent').length, 0)
  assert.equal(life.replayCheck().networkEffects, 0)
}

function checkReads({ life, host }, claim, ...extra) {
  const results = [host.view(qq), host.view(bili), ...extra]
  const { id, revision, channel, at, token, operationId } = claim
  for (const result of results) assert.deepEqual(result.pending, [{ id, revision, channel, at }])
  const json = JSON.stringify([...results, life.status(), life.export()])
  for (const secret of [token, operationId].filter(Boolean)) assert.ok(!json.includes(secret))
}

try {
  const { createLifeStore } = await import(pathToFileURL(join(root, 'tools/lib/life-store.mjs')).href)
  const { prepareExpression, finalizeExpression } =
    await import(pathToFileURL(join(root, 'tools/lib/expression.mjs')).href)
  async function scenario(label, config = {}) {
    stage = label
    let now = Date.parse('2026-12-18T18:00:00Z')
    const accounts = new Set([qq.actor])
    function open() {
      const life = createLifeStore({ dshHome:home, account:'synthetic-' + label, owner:bili.actor,
        now:() => now, config:{ corpusEnabled:false, ...config } })
      const options = { life, zone:'America/Los_Angeles', verifiedQQAccounts:accounts,
        enableIntake:true, allowPreview:true, policyOptions:{ cooldownMinutes:10 } }
      return { life, host:createWhale01Host(options),
        control:createWhale01Control({ ...options, enableCoordination:true }),
        coordinator:createWhale01Coordinator({ ...options, enableUnifiedCoordination:true }) }
    }
    const kit = open()
    const { life, host, coordinator } = kit
    const message = (messageId, text) => life.ingestOwnerMessage({ actor:bili.actor, messageId, text })
    const plan = await host.receive(bili, (await message('plan', '明天 15:00 问我画展怎么样')).id)
    assert.equal(plan.status, 'open')
    now = due
    const draft = host.preview(qq)
    assert.equal(draft.id, plan.id)
    return { ...kit, open, message, accounts, draft,
      advance(minutes) { now += minutes * 60000 },
      async change(text) {
        return host.receive(bili, (await message('change', text)).id,
          { targetId:plan.id, expectedRevision:plan.revision })
      },
      async reserve() {
        const result = await coordinator.reserve(qq, draft)
        assert.equal(result.status, 'reserved')
        assert.ok(typeof result.operationId === 'string' && result.operationId)
        paired(life, result.operationId, 'prepared')
        return result.operationId
      },
    }
  }

  const k = await scenario('old-dm')
  const { life, host, control, coordinator, draft } = k
  const modes = [false, true]
  for (const auto of modes) {
    const token = await life.reserve({ ...dm, auto })
    assert.equal(host.preview(qq), null)
    assert.equal((await coordinator.reserve(qq, draft)).status, 'blocked')
    assert.equal((await life.settle(token, notSent)).status, 'not-sent')
    clear(life)
  }
  stage = 'legacy-control'
  const legacy = await control.reserve(qq, draft)
  assert.equal(legacy.status, 'reserved')
  assert.ok(legacy.token)
  checkReads(k, legacy)
  await assert.rejects(life.reserve(dm), /牵挂/)
  assert.equal(await control.settle(bili, legacy.token, 'not-sent'), 'not-sent')

  stage = 'prepared'
  const key = await k.reserve()
  const claim = paired(life, key, 'prepared')
  checkReads(k, claim)
  for (const auto of modes) {
    assert.equal(life.check({ ...dm, auto }).allow, false)
    await assert.rejects(life.reserve({ ...dm, auto }), /牵挂/)
  }
  let calls = 0
  await assert.rejects(life.dispatch(key, () => { calls++ }), /牵挂/)
  assert.equal(calls, 0)
  await assert.rejects(life.settle(key, notSent), /牵挂/)
  await assert.rejects(control.settle(bili, claim.token, 'sent'), /统一协调器/)
  await assert.rejects(coordinator.begin(bili, key), /派发入口/)
  await assert.rejects(coordinator.begin(qq, claim.token), /无待核对记录/)
  await assert.rejects(coordinator.settle(bili, key, sent))
  paired(life, key, 'prepared')

  stage = 'unknown'
  assert.equal(await coordinator.begin(qq, key), 'dispatching')
  await assert.rejects(coordinator.begin(qq, key), /操作已派发或状态未知/)
  paired(life, key, 'dispatching')
  assert.equal(await coordinator.settle(bili, key, { status:'unknown' }), 'unknown')
  const recovered = k.open()
  const { coordinator:resume } = recovered
  assert.ok(paired(recovered.life, key, 'uncertain').token === claim.token)
  await assert.rejects(resume.begin(qq, key), /操作已派发或状态未知/)
  await assert.rejects(resume.settle(bili, key, { status:'sent' }))
  await assert.rejects(resume.settle(bili, key, { status:'not-sent' }))
  const list = await recovered.host.receive(bili, (await k.message('list', '查看牵挂')).id)
  assert.equal(list.status, 'list')
  checkReads(recovered, claim, list)
  k.advance(11)
  assert.equal(host.preview(bili), null)
  assert.equal((await resume.reserve(qq, draft)).status, 'blocked')
  await assert.rejects(life.reserve(dm), /牵挂/)

  stage = 'exceptions'
  const forged = await life.record('received', { origin:'owner', actor:bili.actor, target:'dm:' + bili.actor,
    text:'你在吗', data:{ visibility:'private', verifiedRole:'owner' } }, 'incoming:bili-dm:forged')
  await assert.rejects(life.reserveOwnerReply(forged.id, dm))
  const event = await k.message('fresh', '你在吗')
  await assert.rejects(life.reserve({ ...dm, role:'reactive', reactive:true }), /牵挂/)
  await assert.rejects(life.reserve({ ...dm, ownerReplyEventId:event.id }), /回复授权/)
  await assert.rejects(life.reserveOwnerReply('missing', dm))
  await assert.rejects(life.reserveOwnerReply(event.id, { ...dm, target:'stranger' }))
  const reply = await life.reserveOwnerReply(event.id, dm)
  assert.equal(life.read().pending[reply].ownerReplyEventId, event.id)
  await assert.rejects(life.reserveOwnerReply(event.id, dm))
  assert.equal((await life.settle(reply, notSent)).status, 'not-sent')
  const comment = await life.reserve({ channel:'comment', scene:'public-comment',
    target:'sample-public', thread:'1:42:top', text:'合成评论' })
  assert.equal((await life.settle(comment, notSent)).status, 'not-sent')
  paired(life, key, 'uncertain')

  stage = 'late'
  const moved = await k.change('改到明天 15:00 问我')
  assert.equal(moved.revision, draft.revision + 1)
  k.advance(1440)
  assert.equal(host.preview(bili), null)
  assert.equal(await resume.settle(bili, key, sent), 'sent')
  await assert.rejects(coordinator.settle(qq, key, sent), /无待核对记录/)
  clear(life, [due])
  const exported = JSON.stringify([life.status(), life.export()])
  for (const secret of [claim.token, key, sent.receipt]) assert.ok(!exported.includes(secret))
  assert.equal(host.preview(bili).revision, moved.revision)

  const changes = [['取消', 'cancelled'], ['改到今天 15:05 问我', 'open'], ['暂停', 'paused'],
    ['我在忙', 'busy'], ['把这件事忘掉', 'forgotten']]
  for (const [text, expected] of changes) {
    const test = await scenario('invalidate-' + expected)
    const id = await test.reserve()
    assert.equal((await test.change(text)).status, expected)
    // The old draft must fail even after contact cooldown and the moved due time.
    test.advance(11)
    assert.equal(await test.coordinator.begin(qq, id), 'blocked')
    clear(test.life)
    if (expected === 'open') assert.equal(test.host.preview(qq).revision, test.draft.revision + 1)
  }

  // Host ingestion can commit before host.receive sees the cancellation.
  // The two messages can even have exactly the same clock timestamp.
  const gap = await scenario('ingress-gap')
  const stale = await gap.reserve()
  const incoming = await gap.message('newer-arrival', '取消')
  assert.equal(await gap.coordinator.begin(qq, stale), 'blocked')
  clear(gap.life)
  assert.equal((await gap.coordinator.reserve(qq, gap.draft)).status, 'blocked')
  assert.equal((await gap.host.receive(bili, incoming.id)).status, 'cancelled')

  const config = await scenario('policy-change')
  const paused = await config.reserve()
  await config.life.pause(true)
  assert.equal(await config.coordinator.begin(qq, paused), 'blocked')
  clear(config.life)

  const duplicate = await scenario('receipt-replay')
  const first = await duplicate.reserve()
  assert.equal(await duplicate.coordinator.begin(qq, first), 'dispatching')
  assert.equal(await duplicate.coordinator.settle(qq, first, sent), 'sent')
  assert.equal(duplicate.life.check(dm).allow, false)
  duplicate.advance(11)
  assert.equal(duplicate.life.check(dm).allow, true)
  assert.equal(duplicate.life.check({ ...dm, text:duplicate.draft.text }).allow, false)
  const another = await duplicate.message('other-plan', '明天 15:00 问我书展怎么样')
  assert.equal((await duplicate.host.receive(bili, another.id)).status, 'open')
  duplicate.advance(1440)
  const second = await duplicate.coordinator.reserve(qq, duplicate.host.preview(qq))
  assert.equal(second.status, 'reserved')
  assert.equal(await duplicate.coordinator.begin(qq, second.operationId), 'dispatching')
  await assert.rejects(duplicate.coordinator.settle(qq, second.operationId, sent), /回执已使用/)
  assert.equal(duplicate.life.read().reminisce.pending.length, 1)
  assert.equal(duplicate.life.read().reminisce.history.length, 1)
  assert.equal(await duplicate.coordinator.settle(bili, second.operationId, notSent), 'not-sent')

  const constrained = await scenario('host-draft', { requireDraft:true })
  const preview = constrained.host.preview(bili)
  assert.equal((await constrained.coordinator.reserve(bili, preview)).status, 'blocked')
  const expression = await prepareExpression(constrained.life, {
    text:preview.text, scene:'private-reply', target:bili.actor,
  })
  const metadata = { draftId:expression.id }
  assert.equal((await constrained.coordinator.reserve(bili, preview, metadata)).status, 'blocked')
  await finalizeExpression(constrained.life, expression.id)
  assert.equal((await constrained.coordinator.reserve(qq, constrained.draft, metadata)).status, 'blocked')
  const ticket = await constrained.coordinator.reserve(bili, preview, metadata)
  assert.equal(ticket.status, 'reserved')
  await assert.rejects(constrained.life.reserve({ ...dm, text:preview.text, ...metadata }), /牵挂/)
  assert.equal(await constrained.coordinator.begin(bili, ticket.operationId), 'dispatching')
  assert.equal(await constrained.coordinator.settle(qq, ticket.operationId, notSent), 'not-sent')
  assert.equal(constrained.life.read().drafts.find(d => d.id === expression.id).status, 'discarded')
  assert.equal((await constrained.coordinator.reserve(bili, preview, metadata)).status, 'blocked')
  clear(constrained.life)

  const revoked = await scenario('revoked')
  const id = await revoked.reserve()
  revoked.accounts.delete(qq.actor)
  await assert.rejects(revoked.coordinator.begin(qq, id), /未获授权/)
  await assert.rejects(revoked.coordinator.settle(qq, id, notSent), /未获授权/)
  paired(revoked.life, id, 'prepared')
  assert.equal(await revoked.coordinator.settle(bili, id, notSent), 'not-sent')
  clear(revoked.life)
  assert.ok(revoked.host.preview(bili))
  console.log('C24 PASS | oldDM=' + modes.length + ' invalidated=' + changes.length +
    ' ingressGap=1 policy=1 replay=1 draft=1 revoked=1 reactive=1 comment=1 unknown=1 late=1 sentEvents=0')
} catch {
  // Assertions and host errors can contain credentials. Log only the fixed stage.
  console.error('C24 FAIL | stage=' + stage)
  process.exitCode = 1
} finally {
  rmSync(home, { recursive:true, force:true, maxRetries:5, retryDelay:100 })
}
