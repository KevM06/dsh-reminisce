// Privileged host-only operations. Never inject this object into a chat,
// expose it as a model tool or use a reservation as a transport receipt.
import { createCoordinator } from '../../lib/coordinator.js'
import { createPortFactory } from './port.js'

export function createWhale01Control(options = {}) {
  const { bind, settings } = createPortFactory(options)
  const { enableCoordination = false } = options
  if (typeof enableCoordination !== 'boolean') throw Error('enableCoordination 必须是布尔值')

  function coordinator(caller) {
    if (!enableCoordination) throw Error('协调器未启用')
    const { principal, port } = bind(caller)
    return { principal, api: createCoordinator(port, settings) }
  }

  return Object.freeze({
    async reserve(caller, draft) {
      const { api, principal } = coordinator(caller)
      return api.reserve(principal, draft)
    },
    async settle(caller, token, outcome) {
      const { api, principal } = coordinator(caller)
      return api.settle(principal, token, outcome)
    },
    async repairIndex(caller) {
      return bind(caller).repairIndex()
    },
  })
}
