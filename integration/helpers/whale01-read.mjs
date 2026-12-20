// Child-process read probe used by the restart test. Synthetic data only.
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [home, source, biliOwner, ownerActor, channel] = process.argv.slice(2)
const { createLifeStore } = await import(pathToFileURL(join(source, 'tools/lib/life-store.mjs')).href)
const { createWhale01Host } = await import(new URL('../../adapters/whale01/bridge.js', import.meta.url).href)
const life = createLifeStore({
  dshHome: home, account: 'fake-self', owner: biliOwner, ownerName: '虚构主人',
  config: { memoryChars: 6000, recentEvents: 20 }, now: Date.now,
})
const host = createWhale01Host({
  life, zone: 'America/Los_Angeles', verifiedQQAccounts: [process.env.WHALE01_QQ_OWNER],
  enableIntake: true, allowPreview: true, ownerActor,
})
const view = host.view({
  channel, actor: channel === 'qq' ? process.env.WHALE01_QQ_OWNER : biliOwner,
  verified: true, scope: 'private', source: 'direct',
})
console.log(JSON.stringify({
  pid: process.pid,
  items: view.items.map(item => ({ id: item.id, topic: item.topic, revision: item.revision, status: item.status })),
  names: view.names,
}))
