// C22 exercises the optional reviewed host hook, real hot store and SQLite FTS.
// Run explicitly with a patched 1.1.0 test checkout. No real profile is needed.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'
import { createWhale01Control } from 'dsh-reminisce/adapters/whale01/control'

assert.ok(process.env.WHALE01_SOURCE, 'Set WHALE01_SOURCE to the patched offline host copy.')
const root = resolve(process.env.WHALE01_SOURCE)
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, ''))
assert.equal(pkg.name, 'dsh-bili-whale')
assert.equal(pkg.version, '1.1.0')
const home = mkdtempSync(join(tmpdir(), 'reminisce-c22-'))
process.env.DSH_HOME = home
const load = file => import(pathToFileURL(join(root, 'tools/lib', file + '.mjs')).href)
const bili = { channel:'bili-dm', actor:'sample-bili', verified:true, scope:'private', source:'direct' }
const qq = { ...bili, channel:'qq', actor:'sample-qq' }

try {
  const [{ createLifeStore }, { redactReminisceSources }, { indexCandidates }, { prepareExpression }] =
    await Promise.all(['life-store', 'reminisce-privacy', 'memory-index', 'expression'].map(load))
  let now = Date.parse('2026-12-18T18:00:00Z')
  function open() {
    const life = createLifeStore({ dshHome:home, account:'example-test-bot', owner:bili.actor,
      now:() => now, config:{ corpusEnabled:false, dynamicMemory:{ recallFallbackLimit:2 } } })
    const options = { life, zone:'America/Los_Angeles', verifiedQQAccounts:[qq.actor],
      enableIntake:true, allowPreview:true, enableCoordination:true, redactSources:redactReminisceSources }
    return { life, host:createWhale01Host(options), control:createWhale01Control(options) }
  }
  const { life, host, control } = open()
  const message = (messageId, text) => life.ingestOwnerMessage({ messageId, text, actor:bili.actor })
  const marker = '紫槐展馆'
  const source = await message('test-plan', '明天 15:00 问我' + marker + '怎么样')
  const first = await host.receive(bili, source.id)
  const update = await life.record('observed', {
    origin:'qq-channel', actor:qq.actor, target:'qq:' + qq.actor,
    text:'【QQ频道｜测试用户对鱼仔说】改到明天 16:00 问我', data:{
      canonical:true, source:'astrbot-qq-shared-memory', syncOrigin:'qq-channel', channel:'qq',
      channelRole:'shared_owner_channel', accountRole:'owner', ownerAccount:qq.actor, senderId:qq.actor,
      selfId:'example-test-bot', role:'user', messageId:'move-01', visibility:'private',
    },
  }, 'qq-channel:' + qq.actor + ':move-01:user')
  const moved = await host.receive(qq, update.id, { targetId:first.id, expectedRevision:first.revision })
  assert.equal(moved.revision, 2)
  const other = await message('test-unrelated', '记住，改天去白桦书店')
  const keep = await host.receive(bili, other.id)
  async function remember(event, text) {
    const p = await life.propose({ sourceIds:[event.id], text, type:'memory', visibility:'private' })
    await life.review(p.id, 'accept')
    return life.read().memories.find(m => m.sourceIds.includes(event.id))
  }
  const removed = await remember(source, '约定去' + marker)
  const kept = await remember(other, '约定去白桦书店')
  await prepareExpression(life, { scene:'private-reply', target:bili.actor, sourceIds:[source.id], text:marker })
  life.rebuildIndex()
  assert.ok(indexCandidates(life.dir, marker).includes(removed.id))
  const reader = life.reader('private-reply')
  assert.ok(reader.get(removed.id))
  assert.ok(reader.recall(marker).items.some(m => m.id === removed.id))
  now = Date.parse('2026-12-20T00:02:00Z')
  const draft = host.preview(qq)
  assert.equal(draft.id, first.id)
  const claim = await control.reserve(qq, draft)
  assert.equal(claim.status, 'reserved')
  const command = await message('test-erase', '把这件事忘掉')
  const hints = { targetId:first.id, expectedRevision:moved.revision }

  const mixed = await life.propose({ sourceIds:[source.id, other.id], text:'混合来源' })
  const before = life.read()
  await assert.rejects(host.receive(bili, command.id, hints), /混合/)
  assert.deepEqual(life.read(), before)
  // Remove only this deliberately injected, unapproved test proposal.
  await life.tx(s => { s.proposals = s.proposals.filter(p => p.id !== mixed.id) })

  life.rebuildIndex = () => { throw Error('injected index failure') }
  const result = await host.receive(bili, command.id, hints)
  assert.deepEqual(result.linked, { scope:'linked-hot', sources:2, memories:1, index:'pending' })
  assert.equal(life.read().reminisce.indexPending, true)
  assert.equal(reader.get(removed.id), null)
  assert.equal(reader.recall(marker).items.length, 0)
  assert.ok(indexCandidates(life.dir, marker).includes(removed.id))

  const reopened = open()
  assert.equal(await reopened.control.repairIndex(qq), 'rebuilt')
  assert.equal(await reopened.control.repairIndex(bili), 'idle')
  assert.deepEqual(indexCandidates(life.dir, marker), [])
  assert.ok(indexCandidates(life.dir, '白桦书店').includes(kept.id))
  assert.ok(reader.get(kept.id))
  assert.equal(reader.context(marker).text.includes(marker), false)
  assert.equal(reader.search(marker).length, 0)
  assert.ok(!JSON.stringify(life.read()).includes(marker))
  assert.ok(!readFileSync(life.file, 'utf8').includes(marker))
  assert.deepEqual(reopened.host.view(qq).items.map(i => i.id), [keep.id])
  assert.equal((await message('test-plan', source.text)).kind, 'redacted')
  await assert.rejects(reopened.host.receive(bili, source.id), /无法核实/)
  await assert.rejects(life.propose({ sourceIds:[source.id], text:'不能用占位重新提案' }), /已删除/)
  await assert.rejects(prepareExpression(life, { scene:'private-reply', target:bili.actor,
    sourceIds:[source.id], text:'不能用占位生成草稿' }), /已删除/)
  assert.equal(reopened.host.view(qq).pending[0].id, undefined)
  assert.equal(await reopened.control.settle(bili, claim.token, 'sent'), 'sent')
  assert.equal(life.read().reminisce.history.length, 1)
  assert.equal(reopened.host.view(qq).items[0].askCount, 0)
  assert.equal(life.replayCheck().networkEffects, 0)
  console.log('C22 PASS | sources=2 memories=1 mixed=blocked index=rebuilt retained=1 replay=blocked')
} finally {
  rmSync(home, { recursive:true, force:true, maxRetries:5, retryDelay:100 })
}
