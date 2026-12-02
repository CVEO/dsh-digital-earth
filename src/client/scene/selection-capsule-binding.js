import { clearSessionSelection, setSessionSelection } from './selection-capsule.js'
import { clearViewerSelection, peekSelection, subscribeSelection } from './selection-tools.js'

/** Mirror committed geometry from a mounted session viewer into the composer dock. */
export function bindSelectionCapsule(sessionId, subscribeViewerReady) {
  if (!sessionId || typeof subscribeViewerReady !== 'function') return undefined
  const owner = Symbol('selection capsule')
  let unsubscribe
  const stopWaiting = subscribeViewerReady((viewer) => {
    const sync = (selection) => setSessionSelection(sessionId, selection, () => clearViewerSelection(viewer), owner)
    unsubscribe = subscribeSelection(viewer, ({ type, selection }) => {
      if (type === 'commit' || type === 'clear') sync(selection)
    })
    sync(peekSelection(viewer))
  })
  return () => {
    stopWaiting?.()
    unsubscribe?.()
    clearSessionSelection(sessionId, { owner })
  }
}
