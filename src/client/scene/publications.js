import { overlayOriginOf, setAgentOverlayHidden } from './agent-overlays.js'
import { runVectorImport } from './vector-import-transaction.js'

const validId = id => typeof id === 'string' && /^[a-z0-9-]{1,64}$/i.test(id)
function edition(layerId, toolId) {
  return typeof toolId === 'string' && /^[a-z0-9._-]{1,96}$/i.test(toolId)
    ? { layerId, toolId } : { layerId }
}

// Only the owning extension can address an edition by id. Captions and
// feature properties are display data, never evidence of a publication.
export function publicationApi(owner, current, layer) {
  const key = id => owner + '/project/' + id
  const ready = () => current().publicationsReady !== false
  const indexOf = id => validId(id) ? current().state.current.drawCommands.findIndex(
    row => row.extensionOwner === key(id) && row.publication?.layerId === id) : -1
  return {
    publish(id, collection, caption, options) {
      if (!validId(id) || !collection?.features?.length) return false
      const versioned = options?.versioned === true
      if (versioned && !ready()) return false
      return layer('project/' + id, 'user').sync(collection, caption,
        versioned ? edition(id, options.toolId) : undefined)
    },
    // Null means the scene has not finished restoring. A retry at this point
    // would race the snapshot and could draw the same edition twice.
    hasPublication:id => ready() ? indexOf(id) >= 0 : null,
    showPublication(id, visible) {
      if (!ready() || typeof visible !== 'boolean') return false
      const index = indexOf(id)
      if (index < 0) return false
      const deps = current()
      const state = deps.state.current
      if (!!state.drawCommands[index].hidden === visible) {
        setAgentOverlayHidden(state, 'draw', index, !visible)
        deps.viewerRef.current?.scene?.requestRender?.()
        deps.onChanged()
      }
      return true
    },
  }
}

export function restoreDrawCommands(state, viewer, saved, draw) {
  const editions = new Set(state.drawCommands.filter(c => c.publication).map(c => c.extensionOwner))
  for (const command of saved) {
    try {
      const { extensionOwner, publication } = command
      const tracked = typeof extensionOwner === 'string'
      if (publication && (!tracked || !validId(publication.layerId) ||
          !extensionOwner.endsWith('/project/' + publication.layerId) || editions.has(extensionOwner))) continue
      const before = state.drawCommands.length
      const render = () => draw(command.geojson, command.style, command.caption, overlayOriginOf(command))
      if (publication) runVectorImport(state, viewer, render)
      else render()
      const restored = state.drawCommands[before]
      if (!restored) continue
      if (command.hidden === true) restored.hidden = true
      if (tracked) restored.extensionOwner = extensionOwner
      if (publication) {
        restored.publication = edition(publication.layerId, publication.toolId)
        editions.add(extensionOwner)
      }
    } catch { /* One stale annotation must not prevent restoring the others. */ }
  }
}
