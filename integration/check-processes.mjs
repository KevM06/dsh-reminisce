// C20 is a separate cross-process check. Run it explicitly, outside node --test.
// Run from the extracted dsh-reminisce root with WHALE01_SOURCE set.
// Only synthetic messages are used. No platform clients or senders are loaded.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const source = process.env.WHALE01_SOURCE
assert.ok(source, 'Set WHALE01_SOURCE to a trusted offline dsh-bili-whale 1.1.0 checkout.')
const root = resolve(source)
const pkg = path => JSON.parse(readFileSync(join(path, 'package.json'), 'utf8').replace(/^\uFEFF/, ''))
assert.equal(pkg(root).name, 'dsh-bili-whale')
assert.equal(pkg(root).version, '1.1.0')
assert.equal(pkg(process.cwd()).name, 'dsh-reminisce')
const fromFile = path => import(pathToFileURL(path).href)
const actor = 'sample-bili-owner'
const principal = { channel:'bili-dm', actor, verified:true, scope:'private', source:'direct' }

async function prepare(home) {
  process.env.DSH_HOME = home
  const { createLifeStore } = await fromFile(join(root, 'tools/lib/life-store.mjs'))
  const { createWhale01Host } = await fromFile(resolve('adapters/whale01/bridge.js'))
  const life = createLifeStore({
    dshHome:home, account:'example-test-bot', owner:actor,
    config:{memoryChars:6000, recentEvents:20}, now:()=>Date.parse('2026-12-18T18:00:00Z'),
  })
  const host = createWhale01Host({life, zone:'America/Los_Angeles',
    enableIntake:true, allowPreview:false, verifiedQQAccounts:new Set(['sample-qq'])})
  return {life,host}
}

if (process.argv[2] === '--worker' && process.send) {
  const {host} = await prepare(process.env.DSH_HOME)
  const next = new Promise(resolve => process.once('message', resolve))
  process.send({ready:true})
  const {id} = await next
  const result = await host.receive(principal,id)
  process.send({status:result.status}, () => process.disconnect())
} else {
  const home = mkdtempSync(join(tmpdir(), 'reminisce-c20-'))
  const workers = []
  try {
    const lock = readFileSync(join(root,'tools/lib/process-lock.mjs'))
    console.log('OS',process.platform,'Node',process.version,'lock SHA256',createHash('sha256').update(lock).digest('hex'))
    const {life} = await prepare(home)
    const ev = await life.ingestOwnerMessage({
      actor, channel:'bili-dm', messageId:'synthetic-01', text:'记住，改天去书店',
    })
    // Wait until both children are ready, then send the same canonical ID.
    let ready = 0
    const statuses = await Promise.all([0,1].map(() => new Promise((resolve,reject)=>{
      const child = fork(fileURLToPath(import.meta.url), ['--worker'], {
        env:{...process.env, DSH_HOME:home}, execArgv:[], timeout:30000,
      })
      workers.push(child)
      let status, announced=false
      child.on('error',reject)
      child.on('message',m=>{
        if (m.ready && !announced) {
          announced=true
          if (++ready===2) for (const worker of workers) worker.send({id:ev.id})
        }
        if (m.status) status=m.status
      })
      child.on('exit',(code,signal)=>{
        if (code===0 && status) resolve(status)
        else reject(new Error('Worker failed or timed out: '+(signal ?? code)))
      })
    })))
    assert.equal(new Set(workers.map(w=>w.pid)).size,2)
    assert.deepEqual(statuses.sort(), ['duplicate','open'])
    const reopened = await prepare(home)
    const state = reopened.life.read()
    assert.equal(state.reminisce.items.length,1)
    assert.equal(state.events.filter(e=>e.id===ev.id).length,1)
    const view = reopened.host.view({...principal,channel:'qq',actor:'sample-qq'})
    assert.equal(view.items.length,1)
    assert.equal(view.items[0].id, state.reminisce.items[0].id)
    assert.equal(view.items[0].revision,1)
    assert.equal(reopened.host.preview(principal),null)
    console.log('C20 PASS | workers=2 open=1 duplicate=1 items=1 revision=1')
  } finally {
    await Promise.all(workers.map(w=>new Promise(done=>{
      if (w.exitCode!==null || w.signalCode!==null) { done(); return }
      w.once('exit',done); w.kill()
    })))
    rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:100})
  }
}
