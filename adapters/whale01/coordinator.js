// Trusted host integration for offline coordination. No transport, scheduler,
// raw receipt token or store is exposed by this object.
import { createHash, randomUUID } from 'node:crypto'
import { local } from '../../lib/language.js'
import { access, candidate } from '../../lib/reminisce.js'
import { applyReceipt, matchDraft } from '../../lib/coordinator.js'
import { createPortFactory } from './port.js'

const binding = actor => createHash('sha256')
  .update(JSON.stringify([actor.channel, actor.actor])).digest('hex')

function pair(state, data, operationId) {
  const op = typeof operationId === 'string' && Object.hasOwn(state.pending, operationId)
    ? state.pending[operationId] : null
  const [claim] = data.pending
  if (op?.channel !== 'reminisce' || op.operationId !== operationId ||
      data.pending.length !== 1 || claim.operationId !== operationId ||
      claim.channel !== op.route || claim.at !== op.at || !claim.token) throw Error('无待核对记录')
  return { claim, op }
}

export function createWhale01Coordinator(options = {}) {
  if (options.enableUnifiedCoordination !== true) throw Error('统一协调器未启用')
  const { life } = options
  if (typeof life?.followupTransaction !== 'function') throw Error('需要支持统一协调的宿主')
  const { bind, settings } = createPortFactory(options)

  function transact(caller, transition) {
    const { principal, project } = bind(caller)
    return life.followupTransaction((state, gate) => {
      // project rechecks the owner and live account set after acquiring the lock.
      const view = project(state)
      return transition({ state, gate, principal, project, view, data:access(view, principal) })
    })
  }

  function finish(data, gate, claim, result) {
    const { operationId, token } = claim
    gate.finish(operationId, result, settings.cooldownMinutes)
    return applyReceipt(data, token, result.status, operationId)
  }

  return Object.freeze({
    async reserve(caller, draft, { draftId } = {}) {
      const ticket = structuredClone(draft)
      return transact(caller, ({ gate, principal, view, data }) => {
        const at = life.now()
        const current = matchDraft(view, principal, settings, at, ticket)
        if (!current) return { status:'blocked' }
        const { id, channel, revision, text } = current
        const operationId = gate.prepare(channel, text, draftId, at)
        if (!operationId) return { status:'blocked' }
        data.pending.push({ id, channel, revision, at, operationId,
          token:randomUUID(), binding:binding(principal) })
        return { status:'reserved', operationId }
      })
    },

    // In the isolated prototype this only marks the handoff boundary. Never
    // treat its return value as a platform receipt or permission to send.
    async begin(caller, operationId) {
      return transact(caller, ({ state, gate, principal, project, data }) => {
        const { claim, op } = pair(state, data, operationId)
        if (claim.binding !== binding(principal)) throw Error('派发入口与原占位不一致')
        if (op.phase !== 'prepared') throw Error('操作已派发或状态未知')
        const now = life.now()
        // Re-run all preview rules on an ephemeral projection. Exclude only
        // this exact pair, never delete an in-flight claim to test eligibility.
        const pending = { ...state.pending }
        delete pending[operationId]
        const projected = project({ ...state, pending, reminisce:{ ...data, pending:[] } })
        const current = candidate(projected, principal, settings, now)
        if (!current || now < claim.at || local(now, settings.zone).date !== local(claim.at, settings.zone).date ||
            current.id !== claim.id || current.revision !== claim.revision ||
            !gate.begin(operationId, current.channel, current.text)) {
          finish(data, gate, claim, { status:'not-sent', verified:true })
          return 'blocked'
        }
        return 'dispatching'
      })
    },

    async settle(caller, operationId, outcome) {
      const result = structuredClone(outcome)
      return transact(caller, ({ state, gate, data }) => {
        const { claim } = pair(state, data, operationId)
        return finish(data, gate, claim, result)
      })
    },
  })
}
