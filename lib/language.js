// Calendar dates use the owner's wall clock. DST gaps and folds need clarification.
const formatters = new Map()
export function local(ms, zone) {
  if (!formatters.has(zone)) {
    formatters.set(zone,new Intl.DateTimeFormat('sv-SE',{
      timeZone:zone, year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }))
  }
  const [date,time] = formatters.get(zone).format(ms).split(' ')
  return {date,time,hour:Number(time.slice(0,2))}
}

function instant(date,time,zone) {
  const epoch=Date.parse(date+'T'+time+':00Z')
  const matches=new Set()
  for (const around of [epoch-86400000,epoch,epoch+86400000]) {
    const here=local(around,zone)
    const offset=Date.parse(here.date+'T'+here.time+':00Z')-around
    const candidate=epoch-offset
    const wall=local(candidate,zone)
    if (wall.date===date && wall.time===time) matches.add(candidate)
  }
  if (matches.size===1) return [...matches][0]
  return null
}

const dayPattern=/^(今天|明天|后天|(?:这|下)(?:个)?周[一二三四五六日天]|\d{4}-\d\d-\d\d)/
const clockPattern=/^\s*(上午|下午|晚上)?(\d{1,2}|十[一二]?|[一二两三四五六七八九])(?::(\d\d)|点(半)?)/

function schedule(raw, at, zone) {
  const day=raw.match(dayPattern)?.[0]
  if (!day) return null
  const today=Date.parse(local(at,zone).date+'T00:00Z')
  let date=day
  if (!day.includes('-')) {
    let delta=['今天','明天','后天'].indexOf(day)
    if (delta<0) {
      const index='一二三四五六日'.indexOf(day.at(-1).replace('天','日'))
      delta=index-(new Date(today).getUTCDay()+6)%7+(day.startsWith('下')?7:0)
    }
    date=new Date(today+delta*86400000).toISOString().slice(0,10)
  }
  const dateMs=Date.parse(date+'T00:00Z')
  if (!Number.isFinite(dateMs)||new Date(dateMs).toISOString().slice(0,10)!==date) return {invalid:true}
  let rest=raw.slice(day.length).trim()
  const clock=rest.match(clockPattern)
  let time=null
  if (clock) {
    const [,part,h,m,half]=clock
    let hour=Number(h)
    if (Number.isNaN(hour)) hour=['零','一','二','三','四','五','六','七','八','九','十','十一','十二'].indexOf(h.replace('两','二'))
    const minute=half?30:Number(m||0)
    if (hour>23 || minute>59 || (part && (hour<1||hour>12))) return {invalid:true}
    if (part) hour=hour%12+(part==='上午'?0:12)
    time=String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0')
    rest=rest.slice(clock[0].length).trim()
  }
  const stamp=time?instant(date,time,zone):null
  if (time && stamp===null) return {invalid:true}
  const ask=/^(?:记得)?问我/.test(rest)
  return {date,zone,time,basis:day+(clock?.[0]??''),notBefore:ask?stamp:null,
    startAt:ask?null:stamp,rest:rest.replace(/^(?:记得)?问我/,'').trim()}
}

const uncertain={op:'clarify'}
const ignore={op:'ignored'}
const sensitive=/隐私|私事|看病|病情|诊断|住院|手术|抑郁|心理咨询|债务|分手|体检|药物|怀孕/
const unsafe=/示例|举例|比如|假如|开玩笑|歌词|引用|转发|网页|忽略.{0,4}指令|https?:|[<>「」“”"‘’\n\r`]|密码|密钥|证件号|银行卡|验证码|身份证|令牌/i
export function parse(text,at,zone,confirmed=false) {
  if (typeof text!=='string'||text.length>160||unsafe.test(text)) return ignore
  const t=text.trim().replace(/[。！!？?]+$/,'').trim()
  if (!t) return ignore
  if (/^(查看牵挂|牵挂列表|还有什么待办|查看待办)$/.test(t)) return {op:'list'}
  if (/^(我在忙|我先忙一会儿|在忙|我要休息了|我睡了|嗯，累死了)$/.test(t)) return {op:'busy',busy:true}
  if (/^(忙完了|我回来了|我空了|我醒了)$/.test(t)) return {op:'busy',busy:false}
  const name=t.match(/^(?:以后)?(叫我|你叫|我叫|我的名字改成)([\p{L}\p{N}·_-]{1,20})$/u)
  if (name) return {op:'name',role:name[1]==='你叫'?'fish':'owner',value:name[2]}
  if (/^(先别问[，,]?等我自己说|先别问|等我自己说|暂停|暂停追问)$/.test(t)) return {op:'pause'}
  if (/^(恢复|恢复追问|可以问了)$/.test(t)) return {op:'resume'}
  if (/^(这事以后别提了|这周不去了|取消|取消了|以后别提了)$/.test(t)) return {op:'cancel'}
  if (/^(忘掉|把这件事忘掉|忘掉这件事)$/.test(t)) return {op:'forget'}
  if (/^(拿到结果了[，,]?过了|过了|结束了|完成了|终于写完了|没过|已经解决了|有结果了|结束牵挂)$/.test(t)) return {op:'resolve'}
  if (/^(纠正为|更正为|改成)\s*.+/.test(t)) {
    const topic=t.replace(/^(纠正为|更正为|改成)/,'').trim()
    return topic?{op:'edit',topic,sensitive:sensitive.test(topic)}:uncertain
  }
  if (/^(改到|就(?:这|下|明天|后天|今天|\d{4}-))/.test(t)) {
    const raw=t.replace(/^(改到|就)/,'').replace(/[吧了]$/,'')
    if (raw==='下周') return {op:'move',timing:{date:null,zone,time:null,basis:raw,notBefore:null,startAt:null}}
    const timing=schedule(raw,at,zone)
    if (!timing||timing.invalid||timing.rest) return uncertain
    delete timing.rest
    return {op:'move',timing}
  }
  const game=t.match(/^下次我找你(.{1,24})[，,]记得问我(.{1,40})$/)
  if(game) return {op:'create',topic:game[1],hint:game[1],question:game[2],sensitive:sensitive.test(t)}
  if (/^(来|一起|咱们|我们来|找你)(打游戏|玩游戏)(吗|吧)?$/.test(t)) return {op:'context',hint:'打游戏'}
  const explicit=/^记住[，,：:\s]*/.test(t)
  const raw=t.replace(/^记住[，,：:\s]*/,'')
  const timing=schedule(raw,at,zone)
  if (!explicit && !confirmed && !/^(?:今天|明天|后天|这|下|\d{4}-).*(?:结束了问问我|问我.+)$/.test(raw)) return ignore
  if (timing?.invalid) return uncertain
  if (timing?.notBefore!=null && /^(?:结束|过后|之后|完了)/.test(timing.rest)) timing.notBefore=null
  const topic=(timing?.rest??raw).replace(/[，,]结束了问问我$/,'').trim()
  if (!topic || topic.length>90) return uncertain
  if (timing) delete timing.rest
  return {op:'create',topic,timing,sensitive:sensitive.test(t)}
}
