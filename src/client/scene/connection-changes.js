const listeners = new Set()
const revisions = new Map()

export const connectionRevision = id => revisions.get(id) || 0
export function onConnectionChanged(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function connectionChanged(id) {
  if (!id) return
  revisions.set(id, connectionRevision(id) + 1)
  for (const notify of listeners) notify(id)
}

