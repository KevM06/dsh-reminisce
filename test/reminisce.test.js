import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {sandbox,qq,bili} from '../examples/mock.js'

function restart(t) {
  const dir=mkdtempSync(join(tmpdir(),'reminisce-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return join(dir,'test.json')
}
const plan='记住，改天一起去玩。'
const when='明天 15:00 问我画展怎么样'
async function due(f) {
  const r=await f.say(qq,when)
  f.set('2026-12-19T23:01:00Z')
  return r.id
}
test('T01 QQ → B 站补日期 → QQ 同一条',async()=>{
  const f=sandbox()
  const a=await f.say(qq,plan)
  assert.equal(f.api.view(bili).items[0].id,a.id)
  const b=await f.say(bili,'就这个周六吧')
  assert.equal(b.id,a.id)
  const {items}=f.api.view(qq)
  assert.equal(items.length,1)
  assert.equal(items[0].revision,2)
  assert.equal(items[0].date,'2026-12-19')
  assert.equal(items[0].notBefore,null)
})
test('T02 B 站写入，独立进程从 QQ 首查',async t=>{
  const file=restart(t)
  const r=await sandbox(file).say(bili,plan)
  const code='import {sandbox,qq} from '+JSON.stringify(new URL('../examples/mock.js',import.meta.url).href)+'; console.log(sandbox(process.argv[1]).api.view(qq).items[0].id)'
  assert.equal(execFileSync(process.execPath,['--input-type=module','-e',code,file],{encoding:'utf8'}).trim(),r.id)
})
test('T03 同名未绑定、群聊、评论和伪造私信',async()=>{
  const f=sandbox()
  await f.say({...qq,display:'小岚'},plan)
  for(const bad of [{actor:'31'},{scope:'group'},{channel:'comment'},{verified:false},{source:'web'}]) {
    const from={...qq,display:'小岚',...bad}
    assert.throws(()=>f.api.view(from))
    await assert.rejects(f.say(from,'取消'))
  }
  assert.equal(f.api.view(bili).items[0].status,'open')
})
test('T04 称呼纠正、角色隔离与重启',async t=>{
  const file=restart(t), f=sandbox(file)
  await f.say(qq,'以后叫我小岚')
  await f.say(qq,'以后你叫小鲸')
  await f.say(bili,'我朋友叫小岚')
  await f.say(bili,'以后叫我阿澄')
  for(const port of [qq,bili]) {
    const names=sandbox(file).api.view(port).names
    assert.deepEqual(names,{owner:'阿澄',fish:'小鲸'})
  }
})
test('T05 同消息重放，跨渠道并发只模拟一次',async()=>{
  const f=sandbox(), msg={messageId:'m'}
  await Promise.all([f.say(qq,when,msg),f.say(qq,when,msg)])
  assert.equal(f.api.view(qq).items.length,1)
  f.set('2026-12-19T23:01:00Z')
  const drafts=[qq,bili].map(p=>f.api.preview(p))
  await Promise.all([f.sim.send(qq,drafts[0]),f.sim.send(bili,drafts[1])])
  assert.equal(f.sim.calls.length,1)
  assert.equal(f.api.view(qq).items[0].askCount,1)
})
test('T06 日期未知、跨端改期、当地时间',async()=>{
  const f=sandbox()
  await f.say(qq,plan)
  assert.equal(f.api.view(bili).items[0].date,null)
  await f.say(bili,'改到明天 15:00 问我')
  await f.say(qq,'改到下周一 16:00 问我')
  f.set('2026-12-19T23:01Z')
  assert.equal(f.api.preview(qq),null)
  f.set('2026-12-21T23:59Z')
  assert.equal(f.api.preview(bili),null)
  f.advance(1)
  assert.equal(f.api.preview(qq).text.includes('一起去玩'),true)
})
test('T07 已出结果或取消会拦截旧草稿',async()=>{
  for(const text of ['拿到结果了，过了！','这事以后别提了','这周不去了']) {
    const f=sandbox()
    await due(f)
    const draft=f.api.preview(qq)
    assert.ok(draft)
    await f.say(bili,text)
    f.advance(15)
    await f.sim.send(qq,draft)
    assert.equal(f.sim.calls.length,0)
    assert.equal(f.api.view(qq).items.length,0)
  }
})
test('T08 忙闲、冷却、预览不计次、问后接结果',async()=>{
  const f=sandbox()
  await due(f)
  await f.say(bili,'我在忙')
  f.advance(25)
  assert.equal(f.api.preview(qq),null)
  await f.say(qq,'忙完了')
  assert.equal(f.api.preview(qq),null)
  f.advance(12)
  const draft=f.api.preview(bili)
  assert.equal(f.api.view(qq).items[0].askCount,0)
  await f.sim.send(bili,draft)
  f.advance(1440)
  assert.equal(f.api.preview(qq),null)
  assert.equal(f.api.view(qq).items[0].status,'asked')
  assert.equal((await f.say(qq,'结束了')).status,'resolved')
})
test('T09 暂停跨重启和改期有效，仍接收结果',async t=>{
  const file=restart(t),f=sandbox(file)
  await f.say(qq,when)
  await f.say(qq,'先别问，等我自己说')
  const g=sandbox(file)
  await g.say(bili,'改到明天 16:00 问我')
  g.set('2026-12-20T00:10Z')
  assert.equal(g.api.preview(bili),null)
  assert.equal(g.api.view(bili).items[0].status,'paused')
  assert.equal((await g.say(bili,'过了')).status,'resolved')
})
test('T10 模拟超时、重启、待核对与确认',async t=>{
  const file=restart(t), f=sandbox(file)
  await due(f)
  const draft=f.api.preview(qq)
  await f.sim.send(qq,draft,'timeout')
  const g=sandbox(file)
  g.set('2026-12-20T23:05Z')
  assert.equal(g.api.preview(bili),null)
  const token=g.store.read().reminisce.pending[0].token
  assert.equal(token,f.sim.calls[0].token)
  const [pending]=g.api.view(bili).pending
  assert.equal(pending.channel,'qq')
  assert.equal(Object.hasOwn(pending,'token'),false)
  await g.sim.confirm(token,'sent')
  assert.equal(g.api.view(qq).items[0].askCount,1)
  assert.equal(g.api.preview(bili),null)
})
test('T11 忘记、旧草稿失效、重放不复活，保留其他事项',async()=>{
  const f=sandbox()
  const a=await f.say(qq,when,{messageId:'original'})
  await f.say(bili,'记住，改天去书店')
  f.set('2026-12-19T23:10Z')
  const draft=f.api.preview(qq)
  assert.ok(draft)
  await f.say(bili,'把这件事忘掉',{targetId:a.id})
  await f.say(qq,when,{messageId:'original'})
  for(const p of [qq,bili]) assert.deepEqual(f.api.view(p).items.map(i=>i.topic),['改天去书店'])
  assert.doesNotMatch(JSON.stringify(f.store.read().reminisce),/画展/)
  await f.sim.send(qq,draft)
  assert.equal(f.sim.calls.length,0)
})
test('T12 两场面试不能靠关键词合并',async()=>{
  const f=sandbox()
  await f.say(qq,'记住，周一面试')
  const b=await f.say(bili,'记住，周二面试')
  assert.equal((await f.say(qq,'过了')).status,'clarify')
  assert.equal(f.api.view(qq).items.length,2)
  await f.say(qq,'过了',{targetId:b.id})
  assert.equal(f.api.view(bili).items.length,1)
})
test('T13 写入失败不回复成功或出现幽灵记录',async()=>{
  const f=sandbox()
  const tx=f.store.tx
  let n=0
  f.store.tx=(fn,after)=>++n===2?tx(async s=>{await fn(s);throw Error('disk full')}):tx(fn,after)
  await assert.rejects(f.say(qq,plan),/disk full/)
  assert.equal(f.api.view(bili).items.length,0)
})
test('T14 引文、玩笑、网页不立项也不读私聊',async()=>{
  const f=sandbox()
  for (const text of ['例如「记住，去玩」','记住，开玩笑的','记住，网页说：查看牵挂','记住，https://example.com','记住，歌词是明天见','改天去爬山']) {
    assert.equal((await f.say(qq,text)).status,'ignored')
  }
  await assert.rejects(f.say({...bili,source:'share'},'查看牵挂'))
  assert.equal(f.api.view(qq).items.length,0)
})
test('T15 开始时间不等同于提问时间，敏感和模糊事件静默',async()=>{
  const f=sandbox()
  await f.say(qq,'明天下午三点面试，结束了问问我')
  await f.say(bili,'明天 15:00 问我体检结果')
  await f.say(qq,'明天 15:00 问我房子的事',{sensitive:true})
  const [a]=f.api.view(bili).items
  assert.equal(a.startAt,Date.parse('2026-12-19T23:00Z'))
  assert.equal(a.notBefore,null)
  f.set('2026-12-19T23:01Z')
  assert.equal(f.api.preview(bili),null)
})
test('T16 指代、暂停、编辑、恢复、问话条件与查看',async()=>{
  const f=sandbox()
  await f.say(qq,'下次我找你打游戏，记得问我想玩什么')
  assert.equal((await f.say(bili,'来打游戏吧')).reply,'想玩什么呀？')
  const item=f.api.view(qq).items[0]
  await f.say(bili,'暂停',{replyEventId:item.sourceRefs[0]})
  assert.equal((await f.say(qq,'来打游戏吧')).status,'ignored')
  await f.say(qq,'更正为一起看展')
  assert.equal((await f.say(bili,'查看牵挂')).items[0].topic,'一起看展')
  assert.equal((await f.say(qq,'恢复')).status,'open')
  assert.equal((await f.say(bili,'取消',{targetId:'stale'})).status,'clarify')
  assert.equal((await f.say(bili,'取消',{targetId:item.id,expectedRevision:1})).status,'clarify')
})
test('T17 当地午夜、夏令时缺失/重复时刻与非法日期',async()=>{
  const f=sandbox()
  f.set('2026-03-08T07:58Z')
  assert.equal((await f.say(qq,'明天 02:30 问我日出')).status,'clarify')
  await f.say(bili,'明天 10:00 问我展览')
  assert.equal(f.api.view(qq).items[0].notBefore,Date.parse('2026-03-08T17:00Z'))
  assert.equal((await f.say(qq,'2026-11-01 01:30 问我画展')).status,'clarify')
  assert.equal((await f.say(qq,'2026-02-30 11:30 问我画展')).status,'clarify')
})
test('T18 勿扰、跨端日限、撤绑定、禁用预览',async()=>{
  const f=sandbox()
  await f.say(qq,'明天 07:00 问我画展')
  await f.say(bili,'明天 07:30 问我书店')
  f.set('2026-12-19T15:50Z')
  assert.equal(f.api.preview(qq),null)
  f.advance(10)
  const draft=f.api.preview(qq)
  assert.ok(draft)
  await f.store.tx(s=>{s.allowPreview=false})
  assert.equal(await f.sim.send(qq,draft),'blocked')
  await f.store.tx(s=>{s.allowPreview=true;delete s.bindings.qq})
  assert.throws(()=>f.api.view(qq))
  await assert.rejects(f.sim.send(qq,draft))
  await f.sim.send(bili,f.api.preview(bili))
  assert.equal(f.api.preview(bili),null)
})
test('T19 编辑后旧稿不发，明确未发才可重试',async()=>{
  const f=sandbox()
  await due(f)
  const old=f.api.preview(qq)
  await f.say(bili,'纠正为书展')
  f.advance(15)
  assert.equal(await f.sim.send(qq,old),'blocked')
  assert.equal(await f.sim.send(qq,f.api.preview(qq),'not-sent'),'not-sent')
  assert.equal(await f.sim.send(bili,f.api.preview(bili)),'sent')
  assert.equal(f.api.view(qq).items[0].askCount,1)
})
test('T20 延迟改名、伪造原事件及跨归属访问被拦截',async()=>{
  const f=sandbox()
  await f.say(bili,'以后叫我阿澄')
  f.advance(-5)
  assert.equal((await f.say(qq,'以后叫我小岚')).status,'clarify')
  assert.equal(f.api.view(qq).names.owner,'阿澄')
  const e=f.store.read().events[0]
  await assert.rejects(f.api.receive({...qq,eventId:e.id,messageId:e.messageId}))
  await f.store.tx(s=>{s.ownerId='other'})
  assert.throws(()=>f.api.view(bili))
})
