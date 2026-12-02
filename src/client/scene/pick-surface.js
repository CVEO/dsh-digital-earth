/**
 * scene/pick-surface.js — turn a screen position into a world point.
 *
 * Prefer Cesium's depth-buffer pick (works on 3D Tiles and 3DGS), then fall back
 * to the globe ray so the bare ellipsoid also returns a point. Kept as a module
 * so the measure/profile click loops share one implementation.
 */
export function pickSurfaceLocation(viewer, position, identify = true) {
  if (!viewer) return null
  if (viewer.scene.pickPositionSupported) {
    try {
      const picked = viewer.scene.pickPosition(position)
      if (picked) {
        const hit = identify && viewer.scene.pick?.(position)
        return { position: picked, source: hit ? 'scene_object' : 'globe' }
      }
    } catch {
      /* fall through to the globe ray pick */
    }
  }
  const ray = viewer.camera.getPickRay(position)
  const world = ray && viewer.scene.globe.pick(ray, viewer.scene)
  return world ? { position: world, source: 'globe' } : null
}

export function pickSurfaceAt(viewer, position) {
  return pickSurfaceLocation(viewer, position, false)?.position ?? null
}
