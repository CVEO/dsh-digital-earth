import { switchNearbyImagery } from '../scene/map-probe.js'
import { clearPlaceMarker, focusNearbyMarker, focusPlace, showNearbyMarkers, subscribeNearbyPick } from '../scene/place-marker.js'
import { subscribeSelection } from '../scene/selection-tools.js'
import { captureSelectionFrame } from '../scene/selection-frame.js'
import { searchViewport } from '../ui/place-results.js'

async function sampleNearbyElevations(viewer, Cesium, center, rows) {
  const result = new Map()
  if (!viewer || !Cesium?.Cartographic?.fromDegrees || !Array.isArray(center) || !rows?.length) return result
  const targetRows = rows.slice(0, 60)
  const cartos = [
    Cesium.Cartographic.fromDegrees(center[0], center[1]),
    ...targetRows.map(row => Cesium.Cartographic.fromDegrees(row.lon, row.lat)),
  ]
  let heights = null
  const provider = viewer.terrainProvider
  if (provider && typeof Cesium.sampleTerrainMostDetailed === 'function' && provider.availability) {
    try {
      const sampled = await Promise.race([
        Cesium.sampleTerrainMostDetailed(provider, cartos.map(c => c.clone())),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
      ])
      if (Array.isArray(sampled) && Number.isFinite(sampled[0]?.height)) {
        heights = sampled.map(c => c?.height)
      }
    } catch { /* fall back to loaded globe tiles */ }
  }
  if (!heights && typeof viewer.scene?.globe?.getHeight === 'function') {
    heights = cartos.map(c => viewer.scene.globe.getHeight(c))
  }
  const base = heights?.[0]
  if (!Number.isFinite(base)) return result
  for (let i = 0; i < targetRows.length; i += 1) {
    const h = heights[i + 1]
    if (Number.isFinite(h)) result.set(targetRows[i].id, Math.round((h - base) * 10) / 10)
  }
  return result
}

export function placeMapActions({ viewerRef, cesiumRef, sourcesRef, changeImagery, dismissAddHint, withTimeout, onDraft, getSession }) {
  return {
    getViewport: () => searchViewport(viewerRef.current),
    onClearMarker: () => clearPlaceMarker(viewerRef.current),
    onSelectionChange: listener => subscribeSelection(viewerRef.current, listener),
    onNearbyMarkers: (rows, options) => showNearbyMarkers(viewerRef.current, cesiumRef.current, rows, options),
    onLocateNearby: row => focusNearbyMarker(viewerRef.current, cesiumRef.current, row),
    onSubscribeNearbyPick: listener => subscribeNearbyPick(viewerRef.current, listener),
    onSampleElevations: (center, rows) => sampleNearbyElevations(viewerRef.current, cesiumRef.current, center, rows),
    onAskNearby: text => {
      const frame = captureSelectionFrame(viewerRef.current)
      onDraft?.({ session: getSession?.(), text, image: frame?.image })
    },
    onTianditu: center => switchNearbyImagery(sourcesRef.current, center, changeImagery, withTimeout),
    onFly: place => {
      const started = focusPlace(viewerRef.current, cesiumRef.current, place)
      if (started) dismissAddHint()
      return started
    },
  }
}
