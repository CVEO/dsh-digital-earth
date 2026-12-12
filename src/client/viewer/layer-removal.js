/**
 * viewer/layer-removal.js — the remove-layer conversation (audit P0-2).
 *
 * A layer row used to delete outright. The row menu now asks through the shared
 * confirm dialog, names the analysis/shader the removal also clears, and offers
 * exactly one level of undo through the toast's action. The caller keeps the
 * dialog-free `removeLayer` path because the command bridge removes layers
 * synchronously and must not block on a promise.
 */
export function createLayerRemoval(deps) {
  const {
    confirm, t, layersRef, viewerRef, analysisRef, shaderEntriesRef, removedLayerRef,
    removeLayer, clearAnalysis, detachShaderForLayer, syncGlobeVisibilityForGlobalTilesets,
    syncLayers, saveSceneSnapshot, showToast,
  } = deps

  /** Re-attach the layer a remove just detached (P0-2: one level of undo). */
  function restoreRemovedLayer() {
    const entry = removedLayerRef.current
    removedLayerRef.current = null
    const viewer = viewerRef.current
    if (!entry || !viewer) return
    layersRef.current.splice(Math.min(entry.index, layersRef.current.length), 0, entry.layer)
    try { viewer.scene.primitives.add(entry.layer.tileset) } catch { /* tileset gone */ }
    syncGlobeVisibilityForGlobalTilesets(viewer, layersRef.current)
    syncLayers()
    saveSceneSnapshot(true)
    viewer.scene.requestRender?.()
  }

  /** P0-2: removal used to fire straight from the row menu with no way back. */
  function confirmRemoveLayer(layer, sideEffects) {
    return confirm({
      title: t('confirm.removeOverlayTitle'),
      message: layer.name,
      detail: sideEffects.length > 0 ? `${t('confirm.clear')}: ${sideEffects.join(' · ')}` : '',
      confirmLabel: t('confirm.remove'),
      cancelLabel: t('btn.cancel'),
      danger: true,
    })
  }

  /** P0-2: the layer row used to delete outright; it now asks, and offers one undo. */
  async function removeLayerWithConfirm(id) {
    const index = layersRef.current.findIndex((item) => item.id === id)
    const layer = layersRef.current[index]
    if (!layer) return null
    const sideEffects = [analysisRef.current.layerId === id ? t('panel.tab.result') : '', shaderEntriesRef.current.has(id) ? t('layers.propsShader') : ''].filter(Boolean)
    if (await confirmRemoveLayer(layer, sideEffects) !== true) return null
    const removed = removeLayer(id)
    if (!removed) return null
    removedLayerRef.current = { layer: removed, index }
    showToast(t('toast.overlayRemoved'), { key: 'layer-removed', action: { label: t('common.undo'), run: restoreRemovedLayer } })
    return removed
  }

  return { removeLayerWithConfirm }
}
