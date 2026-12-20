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
      const { principal, port, repairIndex } = bind(caller)
      const event = port.read().event(eventId)
      if (!event) throw Error('无法核实原私信事件')
      const request = { ...principal, eventId, messageId: event.messageId }
      for (const key of annotations) {
        if (Object.hasOwn(hints, key)) request[key] = hints[key]
      }
      // The core loads and validates the event again inside the host transaction.
      const result = await connect(port, settings).receive(request)
      if (result.status !== 'forgotten' || !result.linked) return result
      try {
        await repairIndex()
      } catch {
        // Erasure committed. Keep the durable retry marker and report partial
        // success without leaking any host error or attempting a second erase.
        return result
      }
      return { ...result, linked: { ...result.linked, index: 'rebuilt' },
        reply: '已清理关联的近期记录并重建索引。归档和备份未清除。' }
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
