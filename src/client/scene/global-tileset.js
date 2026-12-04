import { replacesGlobe } from './content-use.js'

export const GLOBAL_RADIUS_THRESHOLD_M = 6_200_000

/** True when a layer covers the whole planet (Google 3D Tiles or planetary bounding sphere). */
export function isGlobalTilesetLayer(layer) {
  if (!layer || typeof layer !== 'object') return false
  if (replacesGlobe(layer)) return true
  if (layer.isGlobal === true || layer.source?.isGlobal === true) return true
  const radius = Number(layer.tileset?.boundingSphere?.radius)
  return Number.isFinite(radius) && radius >= GLOBAL_RADIUS_THRESHOLD_M
}

export function syncGlobeVisibilityForGlobalTilesets(viewer, layers = []) {
  const globe = viewer?.scene?.globe
  if (!globe) return false
  const hasVisibleSurface = Array.isArray(layers) && layers.some((layer) => layer && layer.visible !== false && layer.tileset?.show !== false && replacesGlobe(layer))
  globe.show = !hasVisibleSurface
  return globe.show
}
