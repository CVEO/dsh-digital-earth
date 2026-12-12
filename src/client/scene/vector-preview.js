// Review outlines live outside the adopted layer and its undo history.
export function createVectorPreview() {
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
      const { type, coordinates } = feature.geometry ?? {}
      const hex = feature.properties?.color
      const color = Cesium.Color.fromCssColorString(/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#38bdf8')
      const active = activeId != null && feature.properties?.id === activeId
      const positions = points => Cesium.Cartesian3.fromDegreesArray(points.flatMap(([x,y]) => [x,y]))
      const line = points => ({ positions:positions(points), width:active ? 4 : 2.5, clampToGround:true, material:color })
      const add = options => {
        const entity = viewer.entities.add(options)
        if (entity) entities.push(entity)
      }
      if (type === 'Point') {
        add({ position:Cesium.Cartesian3.fromDegrees(...coordinates), point:{color,pixelSize:active ? 12 : 8,
          heightReference:Cesium.HeightReference?.CLAMP_TO_GROUND} })
      } else if (type === 'LineString') {
        add({polyline:line(coordinates)})
      } else if (type === 'Polygon' || type === 'MultiPolygon') {
        for (const [outer,...holes] of type === 'Polygon' ? [coordinates] : coordinates) {
          if (!outer?.length) continue
          const hierarchy = new Cesium.PolygonHierarchy(positions(outer),
            holes.map(hole=>new Cesium.PolygonHierarchy(positions(hole))))
          add({polygon:{hierarchy,material:color.withAlpha(active ? 0.24 : 0.11),
            classificationType:Cesium.ClassificationType?.BOTH},polyline:line(outer)})
          for (const hole of holes) add({polyline:line(hole)})
        }
      }
    }
    if (entities.length > 0) viewer.scene?.requestRender?.()
    else owner = null
  }
  function show(viewer, Cesium, feature) {
    showAll(viewer, Cesium, feature ? [feature] : [], feature?.properties?.id ?? null)
  }
  return { show, showAll, clear }
}
