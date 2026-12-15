import { rowsInScreenBox } from './screen-intersection.js'

const listeners = new WeakMap()

// Pick only entities owned by a subscribed preview. Unrelated clicks remain
// available to the host's identify tool.
export function pickVectorPreview(viewer, position) {
  const callbacks = listeners.get(viewer)
  if (!callbacks?.size) return false
  let entity
  try { entity = viewer.scene.pick?.(position)?.id } catch { return false }
  if (!entity) return false
  for (const callback of callbacks) if (callback(entity)) return true
  return false
}

// Review outlines live outside the adopted layer and its undo history.
export function createVectorPreview() {
  const ids = new Map()
  let groups = new Map()
  function onPick(viewer, fn) {
    const callbacks = listeners.get(viewer) ?? new Set()
    listeners.set(viewer, callbacks)
    const pick = entity => {
      if (owner !== viewer || !ids.has(entity)) return false
      fn(ids.get(entity))
      return true
    }
    callbacks.add(pick)
    return () => callbacks.delete(pick)
  }
  function inBox(Cesium, rect) {
    if (!owner || !rect) return []
    const rows = [...groups.values()].filter(row=>row.selectionId!=null)
    return [...new Set(rowsInScreenBox(Cesium, owner, rows, rect).map(row=>row.selectionId))]
  }
  let owner = null
  function remove(group) {
    for (const entity of group.entities) {
      try { owner.entities.remove(entity) } catch { /* ignore */ }
      ids.delete(entity)
    }
  }
  function clear() {
    if (owner && !owner.isDestroyed?.()) {
      for (const group of groups.values()) remove(group)
      owner.scene?.requestRender?.()
    }
    groups.clear()
    ids.clear()
    owner = null
  }
  function showAll(viewer, Cesium, features, activeId = null) {
    if (!viewer?.entities?.add || !Array.isArray(features) || features.length === 0) return clear()
    if (owner !== viewer) clear()
    owner = viewer
    const next = new Map()
    for (const feature of features) {
      const { type, coordinates } = feature.geometry ?? {}
      const hex = feature.properties?.color
      const id = feature.id ?? feature.properties?.id
      const active = activeId != null && id === activeId
      // Draft revisions replace geometry objects. Keep unchanged entities when
      // only the focused feature or the visible subset changes.
      const key = next.has(id ?? feature) ? Symbol() : id ?? feature
      const existing = groups.get(key)
      if (existing && existing.geometry === feature.geometry && existing.hex === hex && existing.active === active) {
        next.set(key, existing)
        groups.delete(key)
        continue
      }
      const entities = []
      next.set(key, { selectionId:id, geometry:feature.geometry, active, hex, entities })
      const color = Cesium.Color.fromCssColorString(/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#38bdf8')
      const positions = points => Cesium.Cartesian3.fromDegreesArray(points.flatMap(([x,y]) => [x,y]))
      const line = points => ({ positions:positions(points), width:active ? 4 : 2.5, clampToGround:true, material:color })
      const add = options => {
        const entity = viewer.entities.add(options)
        if (entity) { entities.push(entity); if (id != null) ids.set(entity, id) }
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
    for (const stale of groups.values()) remove(stale)
    groups = next
    viewer.scene?.requestRender?.()
  }
  function show(viewer, Cesium, feature) {
    showAll(viewer, Cesium, feature ? [feature] : [], feature?.properties?.id ?? null)
  }
  return { show, showAll, clear, onPick, inBox }
}
