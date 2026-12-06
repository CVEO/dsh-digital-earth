import { ellipsoidLocation, readObjectPosition, surfaceReadAt } from './content-use.js'
/**
 * scene/pick-surface.js — turn a screen position into a world point.
 *
 * Prefer Cesium's depth-buffer pick (works on 3D Tiles and 3DGS), then fall back
 * to the globe ray so the bare ellipsoid also returns a point. Kept as a module
 * so the measure/profile click loops share one implementation.
 */
export function pickSurfaceLocation(viewer, position, identify = true, read = surfaceReadAt(viewer, position, undefined, identify)) {
  if (!viewer) return null
  try {
    const picked = readObjectPosition(viewer, position, read)
    if (picked) {
      const hit = identify && read.hit
      return { position: picked, source: hit ? 'scene_object' : 'globe' }
    }
  } catch {
    /* fall through to the globe ray pick */
  }
  if (read.access === 'target') return null
  const ray = viewer.camera?.getPickRay?.(position)
  const world = ray && viewer.scene.globe?.pick?.(ray, viewer.scene)
  return world ? { position: world, source: 'globe' } : null
}

export function pickSurfaceAt(viewer, position) {
  const terrain = viewer?.scene?.globe?.terrainProvider
  const hit = pickSurfaceLocation(viewer, position, Boolean(terrain?.sampleLoadedTerrain))
  if (terrain?.sampleLoadedTerrain && hit?.source === 'globe') {
    const ellipsoid = viewer.scene.globe.ellipsoid
    const carto = ellipsoid.cartesianToCartographic(hit.position)
    const sample = terrain.sampleLoadedTerrain(carto)
    if (!Number.isFinite(sample.height)) return null
    carto.height = sample.height
    return ellipsoid.cartographicToCartesian(carto)
  }
  return hit?.position ?? null
}

/** Profile endpoints supply lon/lat only. Heights come from the selected sampler. */
export function pickProfilePosition(viewer, position) {
  return pickSurfaceLocation(viewer, position, false)?.position ?? ellipsoidLocation(viewer, position)
}
