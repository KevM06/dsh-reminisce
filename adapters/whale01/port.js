// Internal port for a single authenticated private conversation. The host
// authenticates callers BEFORE constructing the principal or writing the event.
import { createHash } from 'node:crypto'
import { access, policy } from '../../lib/reminisce.js'

const denied = () => { throw Error('未获授权的私人入口') }
const validId = value => typeof value === 'string' && value.length > 0 &&
  value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value)

export function rawQQText(event) {
  if (typeof event?.data?.rawText === 'string') return event.data.rawText
  // Only remove the shared-memory hub's own, anchored speaker prefix.
  if (typeof event?.text !== 'string') return null
  const prefix = /^【QQ频道｜[^【】\r\n]+对鱼仔说】/u
  return prefix.test(event.text) ? event.text.replace(prefix, '') : null
}

function normalizeEvent(event, principal, zone) {
  if (!validId(event?.id) || !Number.isFinite(event.at)) return null
  const { actor, channel } = principal
  if (event.actor !== actor || event.deleted || event.withdrawn ||
      (event.visibility !== undefined && event.visibility !== 'private') ||
      (event.channel !== undefined && event.channel !== channel) ||
      (event.verifiedRole !== undefined && event.verifiedRole !== 'owner')) return null
  const data = event.data
  let text, messageId
  if (channel === 'qq') {
    if (event.kind !== 'observed' || event.origin !== 'qq-channel' ||
        event.target !== 'qq:' + actor || data?.canonical !== true ||
        data.source !== 'astrbot-qq-shared-memory' || data.syncOrigin !== 'qq-channel' ||
        data.channel !== 'qq' || data.channelRole !== 'shared_owner_channel' ||
        data.accountRole !== 'owner' || data.role !== 'user' ||
        data.senderId !== actor || data.ownerAccount !== actor || !validId(data.selfId) ||
        data.selfId === actor || actor.includes(':') || data.selfId.includes(':') ||
        (data.visibility !== undefined && data.visibility !== 'private') ||
        !validId(data.messageId) || event.key !== `qq-channel:${actor}:${data.messageId}:user`) return null
    text = rawQQText(event)
    // Message IDs are scoped to a QQ account. The core stores only their hash.
    messageId = JSON.stringify([actor, data.messageId])
  } else {
    messageId = event.externalMessageId
    if (event.kind !== 'received' || event.channel !== 'bili-dm' ||
        event.origin !== 'owner' || event.verifiedRole !== 'owner' ||
        data?.visibility !== 'private' || event.target !== 'dm:' + actor ||
        !validId(messageId) || event.key !== 'incoming:bili-dm:' + messageId) return null
    text = event.text
  }
  if (typeof text !== 'string' || !text.trim()) return null
  return { id: event.id, channel, actor, messageId, ownerDirect: true,
    at: event.at, text, zone: event.zone ?? zone }
}

export function createPortFactory({
  life, zone, verifiedQQAccounts = [], enableIntake = false, allowPreview = false,
  ownerActor, policyOptions = {}, redactSources,
}) {
  const bili = life?.identity?.owner?.mid
  if (!validId(bili) || typeof life.read !== 'function' || typeof life.tx !== 'function' ||
      typeof life.now !== 'function') throw Error('需要已绑定主人的 lifeStore 实例')
  if (typeof enableIntake !== 'boolean' || typeof allowPreview !== 'boolean') {
    throw Error('enableIntake 与 allowPreview 必须是布尔值')
  }
  if (redactSources !== undefined &&
      (typeof redactSources !== 'function' || typeof life.rebuildIndex !== 'function')) {
    throw Error('关联遗忘需要宿主提供 redactSources 和 rebuildIndex')
  }
  if (!validId(zone)) throw Error('需提供已确认的 IANA 时区')
  if (!(verifiedQQAccounts instanceof Set || Array.isArray(verifiedQQAccounts)) ||
      !Array.from(verifiedQQAccounts).every(validId)) {
    throw Error('verifiedQQAccounts 必须是非空账号字符串组成的数组或 Set')
  }
  // A Set is a live view of verified identities. Arrays are snapshots.
  const accounts = verifiedQQAccounts instanceof Set ? verifiedQQAccounts : new Set(verifiedQQAccounts)
  const ownerId = ownerActor ?? createHash('sha256').update('bili-dm:' + bili).digest('hex')
  if (!validId(ownerId)) throw Error('ownerActor 必须是稳定的非空字符串')
  const settings = policy({ ...policyOptions, zone })
  settings.quiet = Object.freeze([...settings.quiet])
  Object.freeze(settings)

  function bind(caller) {
    const { channel, actor, verified, scope, source } = caller ?? {}
    const principal = Object.freeze({ channel, actor, verified, scope, source })
    function authorize() {
      if (!enableIntake || life.policy?.enabled !== true || life.identity?.owner?.mid !== bili ||
          verified !== true || scope !== 'private' || source !== 'direct' || !validId(actor) ||
          !(channel === 'qq' ? accounts.has(actor) : channel === 'bili-dm' && actor === bili)) denied()
    }
    authorize()

    // This hook is available only inside an authorized write transaction.
    // Input IDs come from previously verified events, never from chat hints.
    function forget(state, item) {
      const ids = new Set(item.sourceRefs)
      if (!ids.size || ids.size !== item.sourceRefs.length || ![...ids].every(validId) ||
          state.reminisce.items.some(i => i !== item && i.sourceRefs.some(id => ids.has(id)))) {
        throw Error('遗忘来源缺失或被多条牵挂共用')
      }
      // Recheck each old source against today's bindings, including a
      // different channel or an account revoked since the item was opened.
      const events = new Map(state.events.map(e => [e.id, e]))
      for (const id of ids) {
        const source = events.get(id)
        const channel = source?.kind === 'received' ? 'bili-dm' : 'qq'
        const actor = source?.actor
        if (!validId(actor) || !(channel === 'qq' ? accounts.has(actor) : actor === bili) ||
            !normalizeEvent(source, { channel, actor }, zone)) {
          throw Error('遗忘来源缺失、归档或已撤权')
        }
      }
      const receipt = redactSources(state, [...ids])
      if (receipt?.scope !== 'linked-hot' || receipt.sources !== ids.size ||
          !Number.isSafeInteger(receipt.memories) || receipt.memories < 0) {
        throw Error('宿主未确认关联遗忘，事务中止')
      }
      state.reminisce.indexPending = true
      return { scope: 'linked-hot', sources: ids.size, memories: receipt.memories, index: 'pending' }
    }

    function project(state, writing = false) {
      // The lock may have been contended and the account revoked while waiting.
      authorize()
      return Object.freeze({
        ownerId, enabled: true, bindings: Object.freeze({ [channel]: actor }),
        // Yield to an existing private dispatch or initiative. This is a
        // one-way interlock, not a replacement for the host's send gate.
        allowPreview: allowPreview && life.policy.paused === false &&
          state.settings?.paused !== true && state.affect?.initiativeBlocked !== true &&
          !['generating', 'ready', 'dispatching', 'uncertain'].includes(state.affect?.pendingInitiative?.status) &&
          !Object.values(state.pending ?? {}).some(p => ['dm', 'bili-dm', 'qq'].includes(p.channel)),
        get reminisce() { return state.reminisce },
        set reminisce(value) { state.reminisce = value },
        forgetSources: writing && redactSources ? item => forget(state, item) : undefined,
        event: id => normalizeEvent(state.events.find(e => e.id === id), principal, zone),
      })
    }
    const port = Object.freeze({
      read() { authorize(); return project(life.read()) },
      now: () => life.now(),
      tx(fn, afterCommit) {
        authorize()
        // For linked erasure the compatibility projection also has to be updated.
        return life.tx(state => fn(project(state, true)), afterCommit, { projectionOptional: !redactSources })
      },
    })
    async function repairIndex() {
      if (!redactSources) throw Error('关联遗忘未启用')
      authorize()
      // Rebuild only from a committed checkpoint, under the same writer lock.
      // A crash before the marker clears is safe. Rebuilding is idempotent.
      return life.tx(state => {
        const data = access(project(state), principal)
        if (data.indexPending !== true) return 'idle'
        const result = life.rebuildIndex()
        if (result?.status !== 'ok' || result.revision !== state.revision) {
          throw Error('索引版本不一致')
        }
        delete data.indexPending
        return 'rebuilt'
      })
    }
    return { principal, port, repairIndex }
  }
  return { bind, settings }
}
