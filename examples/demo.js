import {sandbox,qq,bili} from './mock.js'
import assert from 'node:assert/strict'

const f=sandbox()
const start=await f.say(qq,'记住，改天一起去玩。')
console.log('QQ 记下约定  →',f.api.view(bili).items[0].topic)
const updated=await f.say(bili,'就这个周六吧')
assert.equal(updated.id,start.id)
console.log('B 站补日期   →',f.api.view(qq).items[0].date,'（没指定几点，不催问）')
await f.say(qq,'改到明天 15:00 问我')
f.set('2026-12-19T23:05:00Z')
const draft=f.api.preview(qq)
console.log('QQ 到点预览  →',draft.text)
await f.say(bili,'这周不去了')
f.advance(15)
assert.equal(await f.sim.send(qq,draft),'blocked')
console.log('B 站取消后   → 旧稿已拦截。模拟发送次数',f.sim.calls.length)
