/**
 * scene/global-tileset.js — planetary 3D Tiles helpers (e.g. Google Photorealistic 3D Tiles).
 *
 * Keeps ViewerSurface thin: identifies planetary-scale tilesets (by Cesium ion
 * asset id 2275207 or bounding sphere radius >= 6,200 km), hides the underlying
 * globe while a global layer is visible so imagery/terrain underneath do not
 * z-fight or waste requests, and optionally auto-loads Google 3D Tiles on boot.
 */
export const GOOGLE_3D_TILES_ASSET_ID = '2275207'
export const GLOBAL_RADIUS_THRESHOLD_M = 6_200_000

/** True when a layer covers the whole planet (Google 3D Tiles or planetary bounding sphere). */
export function isGlobalTilesetLayer(layer) {
  if (!layer || typeof layer !== 'object') return false
  if (typeof layer.url === 'string' && /^https:\/\/ion\.cesium\.com\/assets\/2275207(?:#|$)/i.test(layer.url)) return true
  if (layer.isGlobal === true || layer.source?.isGlobal === true) return true
  const radius = Number(layer.tileset?.boundingSphere?.radius)
  return Number.isFinite(radius) && radius >= GLOBAL_RADIUS_THRESHOLD_M
}

/** Toggle `viewer.scene.globe.show` opposite to whether any global 3D Tiles layer is visible. */
export function syncGlobeVisibilityForGlobalTilesets(viewer, layers = []) {
  const globe = viewer?.scene?.globe
  if (!globe) return false
  const hasVisibleGlobal = Array.isArray(layers) && layers.some((layer) => layer && layer.visible !== false && isGlobalTilesetLayer(layer))
  globe.show = !hasVisibleGlobal
  return globe.show
}

/** Auto-load Google Photorealistic 3D Tiles on startup when enabled in Settings and ion is configured. */
export async function maybeAutoLoadGlobalIon({ catalog, meta, layers, loadTileset }) {
  if (catalog?.config?.settings?.autoLoadGlobal3d !== true) return false
  if (!meta?.placesUrl || typeof loadTileset !== 'function') return false
  const targetUrl = `https://ion.cesium.com/assets/${GOOGLE_3D_TILES_ASSET_ID}#dsh-connection=ion`
  if (Array.isArray(layers) && layers.some((layer) => layer?.url === targetUrl)) return false
  try {
    const res = await fetch(meta.placesUrl, { credentials: 'same-origin', headers: { 'x-dsh-panel': '1' } })
    if (!res.ok) return false
    const data = await res.json().catch(() => null)
    const ion = data?.providers?.find((entry) => entry.id === 'ion' && entry.enabled && entry.configured)
    if (!ion) return false
    await loadTileset(targetUrl, 'Google Photorealistic 3D Tiles', { kind: 'remote', url: targetUrl, isGlobal: true }, { fly: false })
    return true
  } catch {
    return false
  }
}
