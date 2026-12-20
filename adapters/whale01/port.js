// Internal port for a single authenticated private conversation. The host
// authenticates callers BEFORE constructing the principal or writing the event.
import { createHash } from 'node:crypto'
import { policy } from '../../lib/reminisce.js'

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
  if (event.actor !== actor) return null
  const data = event.data
  let text, messageId
  if (channel === 'qq') {
    if (event.kind !== 'observed' || event.origin !== 'qq-channel' ||
        event.target !== 'qq:' + actor || data?.canonical !== true ||
        data.source !== 'astrbot-qq-shared-memory' || data.syncOrigin !== 'qq-channel' ||
        data.channel !== 'qq' || data.channelRole !== 'shared_owner_channel' ||
        data.accountRole !== 'owner' || data.role !== 'user' ||
        data.senderId !== actor || data.ownerAccount !== actor || data.selfId === actor ||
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
  ownerActor, policyOptions = {},
}) {
  const bili = life?.identity?.owner?.mid
  if (!validId(bili) || typeof life.read !== 'function' || typeof life.tx !== 'function' ||
      typeof life.now !== 'function') throw Error('需要已绑定主人的 lifeStore 实例')
  if (typeof enableIntake !== 'boolean' || typeof allowPreview !== 'boolean') {
    throw Error('enableIntake 与 allowPreview 必须是布尔值')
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

    function project(state) {
      // The lock may have been contended and the account revoked while waiting.
      authorize()
      return Object.freeze({
        ownerId, enabled: true, bindings: Object.freeze({ [channel]: actor }),
        allowPreview: allowPreview && life.policy.paused === false &&
          state.settings?.paused !== true,
        get reminisce() { return state.reminisce },
        set reminisce(value) { state.reminisce = value },
        event: id => normalizeEvent(state.events.find(e => e.id === id), principal, zone),
      })
    }
    const port = Object.freeze({
      read() { authorize(); return project(life.read()) },
      now: () => life.now(),
      tx(fn, afterCommit) {
        authorize()
        // The host checkpoint is authoritative even if its JSON projection fails.
        return life.tx(state => fn(project(state)), afterCommit, { projectionOptional: true })
      },
    })
    return { principal, port }
  }
  return { bind, settings }
}
