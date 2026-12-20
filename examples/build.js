// Bundle the same rules into one network-free page. IDs in this demo are random,
// so its in-memory dedup key needs no cryptographic hashing.
import {readFileSync,writeFileSync} from 'node:fs'
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const source=['../lib/language.js','../lib/reminisce.js','../lib/coordinator.js','../lib/simulation.js','port.js','mock.js']
  .map(read).join('\n').replace(/^import .*$/gm,'').replace(/^export /gm,'')
  .replace(/^const fingerprint = .*$/m,'const fingerprint = parts => JSON.stringify(parts)')
  .replace(/^const config = .*$/m,()=> 'const config = '+read('config.json'))
  .replace(/      if \(file\) \{[^]*?\n      \}/,'')
  .replace(/        if \(file\) \{[^]*?\} else memory/,'        memory')
if(/readFileSync|writeFileSync|createHash|renameSync|^import /m.test(source)) throw Error('browser bundle contains host code')
const page=read('page.html').replace('/* INLINE_CORE */',()=> 'const randomUUID=()=>crypto.randomUUID()\n'+source)
writeFileSync(new URL('../dsh-reminisce.html',import.meta.url),page)
