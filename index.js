import {createReminisce} from './lib/reminisce.js'

export {createReminisce}
export const name = 'dsh-reminisce'

// The host owns the storage, private transports and scheduler.
export function apply(ctx) {
  ctx.provide('reminisce', Object.freeze({connect: createReminisce}))
}
