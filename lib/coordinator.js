// Offline protocol for the host's single coordinator. A committed reservation
// is already an uncertain delivery. It never expires or starts a transport.
import { randomUUID } from 'node:crypto'
import { access, candidate, policy } from './reminisce.js'

// Both reservation paths must compare a draft to the same live candidate.
export function matchDraft(state, actor, cfg, at, ticket) {
  const current = candidate(state, actor, cfg, at)
  if (!ticket || !current || Object.keys(current).some(key => ticket[key] !== current[key])) return null
  return current
}

export function createCoordinator(port, options) {
  const cfg = policy(options)
  cfg.quiet = [...cfg.quiet]

  async function reserve(principal, draft) {
    const actor = structuredClone(principal)
    const ticket = structuredClone(draft)
    return port.tx(state => {
      const at = port.now()
      const current = matchDraft(state, actor, cfg, at, ticket)
      if (!current) return { status: 'blocked' }
      // candidate() checked the owner-wide pending list, time, budgets and
      // binding under this same lock. Never persist the draft or raw account.
      const { id, revision, channel } = current
      const claim = { id, revision, channel, at, token: randomUUID() }
      state.reminisce.pending.push(claim)
      return { status: 'reserved', ...claim }
    })
  }

  async function settle(principal, token, outcome) {
    const actor = structuredClone(principal)
    return port.tx(state => applyReceipt(access(state, actor), token, outcome))
  }

  return Object.freeze({ reserve, settle })
}

// Shared transaction mutation for the coordinator and legacy test simulator.
// The caller must authorize access to this owner's state inside the transaction.
export function applyReceipt(data, token, outcome, operationId) {
  if (!['unknown', 'sent', 'not-sent'].includes(outcome)) throw Error('需要明确回执')
  const index = data.pending.findIndex(p => p.token === token)
  if (typeof token !== 'string' || !token || index < 0) throw Error('无待核对记录')
  if (data.pending[index].operationId !== operationId) throw Error('联动占位只能由统一协调器核对')
  if (outcome === 'unknown') return outcome

  const [claim] = data.pending.splice(index, 1)
  if (outcome === 'sent') {
    data.history.push(claim.at)
    data.lastContact = Math.max(data.lastContact ?? claim.at, claim.at)
    const item = claim.id && data.items.find(i => i.id === claim.id)
    // A late receipt consumes the original day's budget, never a newer
    // revision. Older simulator checkpoints have no revision on the claim.
    if (item && ['open', 'asked'].includes(item.status) &&
        (claim.revision === undefined || item.revision === claim.revision)) {
      item.askCount++
      item.lastAsk = claim.at
      item.status = 'asked'
      item.revision++
    }
  }
  return outcome
}
