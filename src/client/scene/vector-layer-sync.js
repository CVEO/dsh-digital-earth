import { removeAgentOverlay } from './agent-overlays.js'

// Key by owner across scene restores. Replacing a layer must never remove
// its predecessor if the renderer failed to create the new command.
export function createVectorLayerSync({ owner, getState, getViewer, draw, onChanged, t, style = 'violet' }) {
  if (!owner) throw Error('missing_layer_owner')
  const lookup = state => state.drawCommands.findLastIndex(row => row.extensionOwner === owner)
  function clear() {
    const state = getState()
    const index = lookup(state)
    if (index < 0) return { removed: 0 }
    const removed = removeAgentOverlay(state, getViewer(), 'draw', index)
    if (removed) onChanged?.({ features: 0 })
    return { removed: removed ? 1 : 0 }
  }
  function sync(collection, caption) {
    const state = getState()
    const viewer = getViewer()
    if (!state || !viewer) return false
    if (!collection?.features?.length) { clear(); return true }
    const previous = lookup(state)
    const before = state.drawCommands.length
    try {
      draw(collection, style, caption || t('annotation.batch'), 'user')
    } catch { return false }
    const command = state.drawCommands[before]
    if (!command) return false
    command.extensionOwner = owner
    if (previous >= 0) removeAgentOverlay(state, viewer, 'draw', previous)
    onChanged?.({features:collection.features.length})
    return true
  }
  return {sync, clear}
}
