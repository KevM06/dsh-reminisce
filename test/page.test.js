import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {webcrypto} from 'node:crypto'

// Exercise the actual generated script in a minimal DOM, with no network APIs.
test('T21 离线网页六步引导、自由试聊与重置',async()=>{
  const html=readFileSync(new URL('../dsh-reminisce.html',import.meta.url),'utf8')
  const source=html.split('<script type="module">')[1].split('</script>')[0]
  const make=()=>({children:[],setAttribute(){},replaceChildren(...rows){this.children=rows},
    append(...rows){this.children.push(...rows)}})
  const ui=Object.fromEntries([...html.matchAll(/ id="(.*?)"/g)].map(m=>[m[1],make()]))
  const form=make()
  const document={getElementById:id=>ui[id],createElement:make,querySelector:()=>form}
  const {sandbox,qq,bili}=runInNewContext(source+'\n;({sandbox,qq,bili})',
    {document,structuredClone,crypto:webcrypto})
  for(let i=0;i<4;i++) await ui.next.onclick()
  assert.match(ui.draft.textContent,/一起去玩/)
  await ui.next.onclick()
  await ui.next.onclick()
  assert.match(ui.log.textContent,/已拦截/)
  assert.match(ui.calls.textContent,/0 次/)
  ui.bili.onclick()
  ui.text.value='记住，改天去书店'
  await form.onsubmit({preventDefault(){}})
  ui.qq.onclick()
  assert.match(ui.count.textContent,/1 条/)
  ui.reset.onclick()
  assert.match(ui.count.textContent,/0 条/)

  // Exercise the embedded core as well as the displayed UI. An outdated
  // generated file would still expose a token even if the UI never prints it.
  const f=sandbox()
  await f.say(qq,'明天 15:00 问我画展怎么样')
  f.set('2026-12-19T23:01Z')
  assert.equal(await f.sim.send(qq,f.api.preview(qq),'timeout'),'unknown')
  for(const result of [f.api.view(qq),await f.say(bili,'查看牵挂')]) {
    assert.equal(result.pending.length,1)
    assert.equal(Object.hasOwn(result.pending[0],'token'),false)
    assert.equal(JSON.stringify(result).includes(f.sim.calls[0].token),false)
  }
})
