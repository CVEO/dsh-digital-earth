// Review outlines live outside the adopted layer and its undo history.
export function createInstancePreview() {
  const entities = []
  let owner = null
  function clear() {
    if (entities.length > 0 && !owner?.isDestroyed?.()) {
      for (const entity of entities) {
        try { owner.entities.remove(entity) } catch { /* ignore */ }
      }
      owner.scene?.requestRender?.()
    }
    entities.length = 0
    owner = null
  }
  function showAll(viewer, Cesium, features, activeId = null) {
    clear()
    if (!viewer?.entities?.add || !Array.isArray(features) || features.length === 0) return
    owner = viewer
    for (const feature of features) {
      const ring = feature?.geometry?.coordinates?.[0]
      if (feature?.geometry?.type !== 'Polygon' || !ring?.length) continue
      const hex = feature.properties?.color
      const color = Cesium.Color.fromCssColorString(/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#38bdf8')
      const active = activeId != null && feature.properties?.id === activeId
      const positions = Cesium.Cartesian3.fromDegreesArray(ring.flatMap(([x, y]) => [x, y]))
      const classificationType = Cesium?.ClassificationType?.BOTH
      const entity = viewer.entities.add({
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(positions),
          material: color.withAlpha(active ? 0.24 : 0.11),
          ...(classificationType !== undefined ? { classificationType } : {}),
        },
        polyline: { positions, width: active ? 4 : 2.5, clampToGround: true, material: color },
      })
      if (entity) entities.push(entity)
    }
    if (entities.length > 0) viewer.scene?.requestRender?.()
    else owner = null
  }
  function show(viewer, Cesium, feature) {
    showAll(viewer, Cesium, feature ? [feature] : [], feature?.properties?.id ?? null)
  }
  return { show, showAll, clear }
}
