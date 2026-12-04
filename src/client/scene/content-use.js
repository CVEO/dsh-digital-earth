/** Visible source identities follow the live scene across menus, tools and capture pipelines. */
const sourcesByViewer = new WeakMap()
export function registerContentSources(viewer, readSources) {
  sourcesByViewer.set(viewer, readSources)
}

function matchesSource(layer, predicate) {
  return [layer, layer?.source, layer?.tileset?.resource].some(source => {
    if (!source) return false
    const address = typeof source === 'string' ? source : source.url
    let url
    try { if (address) url = new URL(address) } catch { /* local or relative source */ }
    return predicate(source, url)
  })
}

function isPhotorealisticSurface(source, url) {
  return (source.type === 'ion' && String(source.assetId) === '2275207') ||
    (/^(?:ion|api)\.cesium\.com$/i.test(url?.hostname) && /\/assets\/2275207(?:\/|$)/.test(url.pathname)) ||
    (url?.hostname === 'tile.googleapis.com' && url.pathname === '/v1/3dtiles/root.json')
}

export function replacesGlobe(layer) {
  return matchesSource(layer, isPhotorealisticSurface)
}

export function isSamplingMesh(layer) {
  return layer && layer.visible !== false && layer.tileset?.show !== false &&
    layer.kind !== '3dgs' && !layer.tileset?.isGaussianSplat
}

export function isTilesetHit(object, tileset) {
  if (!object || !tileset) return false
  return (
    object === tileset ||
    object.primitive === tileset ||
    object.tileset === tileset ||
    object.content?.tileset === tileset ||
    object.primitive?.tileset === tileset
  )
}

/** Only a positively identified layer can contribute rendered depth in a mixed scene. */
export function surfaceReadAt(viewer, position, hit, identify = true) {
  if (hit === undefined && identify) hit = viewer?.scene?.pick?.(position, 1, 1)
  const visible = (sourcesByViewer.get(viewer)?.() ?? []).filter(source => source && source.visible !== false && source.tileset?.show !== false)
  const layer = visible.find(source => isTilesetHit(hit, source?.tileset))
  return { hit, layer, access: layer && visible.length > 1 ? 'target' : 'depth' }
}

export function readObjectPosition(viewer, position, read) {
  if (read?.access === 'target') {
    const ray = viewer.camera?.getPickRay?.(position)
    const hit = ray && viewer.scene.pickFromRay?.(ray)
    if (!isTilesetHit(hit?.object, read.layer.tileset)) return null
    if (read.hit?.featureId != null && hit.object?.featureId !== read.hit.featureId) return null
    return hit.position
  }
  if (viewer?.scene?.pickPositionSupported) return viewer.scene.pickPosition(position)
  return null
}

/** Geographic fallback for profile endpoints without rendered depth. */
export function ellipsoidLocation(viewer, position) {
  return viewer?.camera?.pickEllipsoid?.(position, viewer.scene?.globe?.ellipsoid) ?? null
}
