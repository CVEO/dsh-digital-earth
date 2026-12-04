import { tilesetResource } from '../api.js'
import { resolveFrameSource } from './raster-time.js'
import { buildTilesetLoadOptions } from './tileset-diagnostics.js'
import { connectionRevision, onConnectionChanged } from './connection-changes.js'

export function watchViewerConnections(deps) {
  const { viewerRef, cesiumRef, sourcesRef, imageryRef, rasterFramesRef, layersRef, overlayLayersRef } = deps
  return onConnectionChanged(id => {
    const viewer = viewerRef.current
    const catalog = sourcesRef.current
    if (!viewer || !catalog) return
    const rev = connectionRevision(id)
    const current = () => viewer === viewerRef.current && rev === connectionRevision(id)
    const imagery = catalog.imagery.find(s => s.id === catalog.settings.imagery)
    if (imagery && resolveFrameSource(imagery, rasterFramesRef.current[imagery.id] || 0).connectionId === id) {
      if (imageryRef.current) imageryRef.current.show = false
      void deps.applyImagery(imagery.id, true)
    }
    const terrain = catalog.terrain.find(s => s.id === catalog.settings.terrain)
    if (terrain?.connectionId === id) void deps.applyTerrain(terrain.id, true)
    const overlays = overlayLayersRef.current
    if (overlays) {
      for (const src of catalog.rasterOverlays || []) {
        const index = overlays.getFrame(src.id)
        if (resolveFrameSource(src, index).connectionId !== id) continue
        if (overlays.getLayer(src.id)) void overlays.setFrame(src.id, index, true)
        else void overlays.add(src, index)
      }
    }
    for (const layer of layersRef.current) {
      if (!layer.url?.startsWith('https://ion.cesium.com/assets/') || !layer.url.endsWith('#dsh-connection=' + id)) continue
      const old = layer.tileset
      old.show = false
      let expired = false
      const run = async () => {
        const C = cesiumRef.current
        const resource = await tilesetResource(C, layer.url)
        const next = await C.Cesium3DTileset.fromUrl(resource, buildTilesetLoadOptions({ maximumScreenSpaceError: old.maximumScreenSpaceError, showCreditsOnScreen: old.showCreditsOnScreen }))
        if (expired) next.destroy()
        return next
      }
      void deps.withTimeout(run(), 15000).then(async next => {
        if (!current() || !layersRef.current.includes(layer) || layer.tileset !== old) { next.destroy(); return }
        // The analysis owns references to the old tileset (e.g. clipping planes).
        const analysis = deps.analysisRef.current.layerId === layer.id ? deps.analysisCommandRef.current : null
        if (analysis) deps.clearAnalysis()
        next.modelMatrix = old.modelMatrix
        next.style = old.style
        next.customShader = old.customShader
        next.debugWireframe = old.debugWireframe
        next.show = layer.visible
        viewer.scene.primitives.add(next)
        layer.tileset = next
        viewer.scene.primitives.remove(old)
        viewer.scene.requestRender()
        if (analysis) await deps.analyzeCommand(analysis)
      }).catch(err => { expired = true; if (current()) deps.onError(err) })
    }
    viewer.scene.requestRender()
  })
}
