import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {apply, createReminisce, name} from 'dsh-reminisce'
import {fixturePort} from '../examples/port.js'
import {sandbox, qq, bili} from '../examples/mock.js'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('T22 包名、Cordis 挂载项、服务和演示页一致', () => {
  const manifest = JSON.parse(read('package.json'))
  assert.equal(name, 'dsh-reminisce')
  assert.equal(manifest.name, name)
  assert.match(manifest.description, /^牵挂 · /)
  assert.match(read('README.md'), /^# 牵挂 · Reminisce/)
  const patch = read(manifest.dsh.bundle.patch)
  assert.match(patch, /^\s*- id: dsh-reminisce\s*$/m)
  assert.match(patch, /^\s*name: dsh-reminisce\s*$/m)
  assert.match(read('dsh-reminisce.html'), /<title>牵挂 · Reminisce/)
  const services = new Map()
  apply({provide: (id, service) => services.set(id, service)})
  assert.deepEqual([...services.keys()], ['reminisce'])
  assert.equal(services.get('reminisce').connect, createReminisce)
})

test('T23 独立入口与 DSH 服务共用一个事项和同一份状态', async () => {
  const f = sandbox()
  const services = new Map()
  apply({provide: (id, service) => services.set(id, service)})
  const api = services.get('reminisce').connect(fixturePort(f.store), {zone:'America/Los_Angeles'})
  const {id} = await f.say(qq, '记住，改天一起去玩。')
  assert.equal(api.view(bili).items[0].id, id)
  assert.equal(f.store.read().reminisce.items[0].id, id)
  assert.equal(api.preview(qq), null)
  assert.equal(api.send, undefined)
})
