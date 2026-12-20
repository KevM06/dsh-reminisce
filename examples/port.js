// Portable example. The host owns the transaction, binding map and inbox.
// Only the reminisce field can be changed by this adapter.
export function fixturePort(store) {
  function project(s) {
    return {
      ownerId:s.ownerId, bindings:s.bindings, enabled:s.enabled, allowPreview:s.allowPreview,
      get reminisce(){return s.reminisce},
      set reminisce(data){s.reminisce=data},
      event:id=>s.events.find(e=>e.id===id)
    }
  }
  return {read:()=>project(store.read()), now:()=>store.now(),
    tx:(fn,after)=>store.tx(s=>fn(project(s)),after)}
}
