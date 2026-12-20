// Optional integration. Importing the default plugin never loads a host store.
import { createReminisce } from '../../lib/reminisce.js'
import { createPortFactory } from './port.js'

const annotations = ['targetId', 'replyEventId', 'expectedRevision', 'confirmed', 'sensitive']

/**
 * Supply the host's lifeStore, verified QQ accounts and a confirmed zone.
 * The optional connect function is the DSH reminisce service's factory.
 * Credentials, event ownership and live bindings are checked on every call.
 */
export function createWhale01Host(options = {}) {
  const { bind, settings } = createPortFactory(options)
  const connect = options.connect ?? createReminisce
  return Object.freeze({
    async receive(caller, eventId, hints = {}) {
      if (typeof eventId !== 'string' || !eventId.trim()) throw Error('需要宿主事件 ID')
      const { principal, port } = bind(caller)
      const event = port.read().event(eventId)
      if (!event) throw Error('无法核实原私信事件')
      const request = { ...principal, eventId, messageId: event.messageId }
      for (const key of annotations) {
        if (Object.hasOwn(hints, key)) request[key] = hints[key]
      }
      // The core loads and validates the event again inside the host transaction.
      return connect(port, settings).receive(request)
    },
    view(caller) {
      const { principal, port } = bind(caller)
      return connect(port, settings).view(principal)
    },
    preview(caller) {
      const { principal, port } = bind(caller)
      return connect(port, settings).preview(principal)
    },
  })
}
