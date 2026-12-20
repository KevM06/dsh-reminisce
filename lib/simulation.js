// A deterministic receipt simulator only. Not exposed as a DSH service.
import { createCoordinator, applyReceipt } from './coordinator.js'

export function simulation(port, options) {
  const calls = []
  const coordinator = createCoordinator({
    now: () => port.now(),
    tx: fn => port.tx(fn, result => {
      if (result.status === 'reserved') calls.push({ token: result.token, channel: result.channel })
      return result
    }),
  }, options)

  // Legacy test helper for reopening a fixture with only a pending token.
  async function confirm(token, outcome) {
    if (!['sent', 'not-sent'].includes(outcome)) throw Error('需要明确回执')
    return port.tx(state => {
      const data = state.reminisce
      if (state.enabled !== true || !state.ownerId || data?.version !== 1 ||
          data.ownerId !== state.ownerId) throw Error('无待核对记录')
      return applyReceipt(data, token, outcome)
    })
  }

  async function send(principal, draft, outcome = 'sent') {
    if (!['sent', 'not-sent', 'timeout'].includes(outcome)) throw Error('需要明确回执')
    const actor = structuredClone(principal)
    const claim = await coordinator.reserve(actor, draft)
    if (claim.status === 'blocked') return 'blocked'
    if (outcome === 'timeout') return 'unknown'
    return coordinator.settle(actor, claim.token, outcome)
  }
  return { calls, send, confirm }
}
