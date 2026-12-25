import { flyToPlace3D } from './fly-target.js'
import { motionDuration } from './motion.js'
import { nearbyAppearance } from '../nearby-appearance.js'
import { anchorReticleUri, glassLabelPillUri, nearbyBadgeUri, smoothPolylineCoords } from './place-marker-svg.js'
import { getPlaceOverlay } from './place-overlay.js'

const markerId = 'digital-earth-selected-place'
const markerLabelId = 'digital-earth-selected-place-label'
const referenceLineId = 'digital-earth-place-reference-line'
const referenceLineCasingId = 'digital-earth-place-reference-line-glow'
const nearbyPrefix = 'digital-earth-nearby:'
const nearbyScopeId = 'digital-earth-nearby-scope'
const nearbyScopeTagId = 'digital-earth-nearby-scope-tag'
const nearbyByViewer = new WeakMap()
const nearbyPickListeners = new WeakMap()

function clearReferenceLine(viewer) {
  const removedCasing = viewer?.entities?.removeById(referenceLineCasingId)
  const removedCore = viewer?.entities?.removeById(referenceLineId)
  if (removedCasing || removedCore) viewer.scene.requestRender()
}

function colorWithAlpha(Cesium, hex, alpha) {
  const base = Cesium.Color?.fromCssColorString?.(hex)
  return base?.withAlpha ? base.withAlpha(alpha) : base
}

function circleDegrees([lon, lat], radiusMeters, steps = 72) {
  const latRad = (lat * Math.PI) / 180
  const dLat = radiusMeters / 110574
  const dLon = dLat / Math.max(0.05, Math.cos(latRad))
  const coords = []
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2
    coords.push(lon + Math.cos(theta) * dLon, lat + Math.sin(theta) * dLat)
  }
  return { coords, north: [lon, lat + dLat] }
}

function drawNearbyScope(viewer, Cesium, area, overlay) {
  viewer.entities.removeById(nearbyScopeId)
  viewer.entities.removeById(nearbyScopeTagId)
  overlay?.setScopeTag(null)
  if (!area || !Cesium.Cartesian3?.fromDegreesArray) return
  let flat = null
  let radiusTag = null
  if (Array.isArray(area.center) && Number.isFinite(area.radius) && area.radius > 0) {
    const ring = circleDegrees(area.center, area.radius)
    flat = ring.coords
    const km = area.radius >= 1000 ? `${area.radius / 1000} km` : `${area.radius} m`
    radiusTag = { pos: ring.north, text: `R = ${km}` }
  } else if (Array.isArray(area.ring) && area.ring.length >= 3) {
    const ring = area.ring.slice()
    const [firstLon, firstLat] = ring[0]
    const [lastLon, lastLat] = ring[ring.length - 1]
    if (firstLon !== lastLon || firstLat !== lastLat) ring.push(ring[0])
    flat = ring.flat()
  }
  if (!flat?.length) return
  const positions = Cesium.Cartesian3.fromDegreesArray(flat)
  const strokeColor = colorWithAlpha(Cesium, '#38bdf8', 0.78)
  const strokeMaterial = typeof Cesium.PolylineDashMaterialProperty === 'function'
    ? new Cesium.PolylineDashMaterialProperty({ color: strokeColor, dashLength: 14 })
    : strokeColor
  const fill = colorWithAlpha(Cesium, '#38bdf8', 0.035)
  viewer.entities.add({
    id: nearbyScopeId,
    polyline: { positions, width: 1.8, clampToGround: true, material: strokeMaterial },
    ...(Cesium.PolygonHierarchy && {
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(positions),
        material: fill,
        ...(Cesium.ClassificationType && { classificationType: Cesium.ClassificationType.BOTH }),
      },
    }),
  })
  if (radiusTag && Cesium.Cartesian3?.fromDegrees) {
    const tagPosition = Cesium.Cartesian3.fromDegrees(radiusTag.pos[0], radiusTag.pos[1])
    if (overlay) {
      overlay.setScopeTag({ position: tagPosition, text: radiusTag.text })
    } else {
      const pill = glassLabelPillUri(radiusTag.text, '#38bdf8')
      viewer.entities.add({
        id: nearbyScopeTagId,
        position: tagPosition,
        billboard: {
          image: pill.uri, width: pill.width, height: pill.height,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      })
    }
  }
}

function notifyNearbyPick(viewer, rowId) {
  for (const listener of nearbyPickListeners.get(viewer) ?? []) listener(rowId)
}

function highlightNearbyEntity(viewer, state, entityId) {
  const previous = state?.selection && viewer.entities.getById(state.selection)
  if (previous) {
    if (previous.billboard) previous.billboard.scale = 1
    if (previous.label) {
      previous.label.show = Boolean(state.defaultShow?.get(state.selection))
      previous.label.distanceDisplayCondition = state.defaultRange?.get(state.selection)
    }
  }
  const current = entityId && viewer.entities.getById(entityId)
  if (current && state) {
    if (current.billboard) current.billboard.scale = 1.45
    if (current.label) {
      current.label.show = true
      current.label.distanceDisplayCondition = undefined
    }
    state.selection = entityId
  }
  const rowId = entityId?.startsWith(nearbyPrefix) ? entityId.slice(nearbyPrefix.length) : null
  state?.overlay?.setSelected(rowId)
}

export function subscribeNearbyPick(viewer, listener) {
  if (!viewer || typeof listener !== 'function') return () => {}
  let set = nearbyPickListeners.get(viewer)
  if (!set) {
    set = new Set()
    nearbyPickListeners.set(viewer, set)
  }
  set.add(listener)
  return () => { set.delete(listener) }
}

export function pickNearbyMarker(viewer, position) {
  if (!viewer?.scene?.pick || !position) return false
  const picked = viewer.scene.pick(position)
  const entityId = picked?.id?.id
  if (typeof entityId !== 'string' || !entityId.startsWith(nearbyPrefix)) return false
  const state = nearbyByViewer.get(viewer)
  highlightNearbyEntity(viewer, state, entityId)
  viewer.scene.requestRender?.()
  notifyNearbyPick(viewer, entityId.slice(nearbyPrefix.length))
  return true
}

export function showNearbyMarkers(viewer, Cesium, rows = [], options = {}) {
  if (!viewer?.entities || !Cesium || viewer.isDestroyed?.()) return
  const overlay = getPlaceOverlay(viewer, Cesium)
  const state = nearbyByViewer.get(viewer)
  for (const id of state?.ids ?? []) viewer.entities.removeById(id)
  drawNearbyScope(viewer, Cesium, options.area ?? null, overlay)
  const preset = options.preset ?? 'water'
  const ids = new Set()
  const images = new Map()
  const defaultShow = new Map()
  const defaultRange = new Map()
  const points = []
  const overlayItems = []
  const highRange = Cesium.DistanceDisplayCondition && new Cesium.DistanceDisplayCondition(0, 2600)
  const waterRange = Cesium.DistanceDisplayCondition && new Cesium.DistanceDisplayCondition(0, 1800)
  const labelBg = colorWithAlpha(Cesium, '#0f172a', 0.88)

  for (const row of rows) {
    if (!row.id || !Number.isFinite(row.lon) || !Number.isFinite(row.lat) ||
        Math.abs(row.lon) > 180 || Math.abs(row.lat) > 90) continue
    const id = nearbyPrefix + row.id
    if (ids.has(id)) continue
    const { color, tier, size } = nearbyAppearance(row.group, preset)
    const isBadge = tier !== 'low'
    const position = Cesium.Cartesian3.fromDegrees(row.lon, row.lat)
    points.push(position)
    const name = row.name || row.category || row.id
    const showDefault = Boolean(row.name && (tier === 'high' || tier === 'water'))
    const range = tier === 'high' ? highRange : tier === 'water' ? waterRange : undefined

    if (overlay) {
      overlayItems.push({
        id: row.id, group: row.group, color, isBadge, name, position, showDefault,
        labelMaxHeight: tier === 'high' ? 2400 : 1700,
      })
    } else {
      const imageKey = `${row.group}:${color}:${size}:${isBadge}`
      if (!images.has(imageKey)) images.set(imageKey, nearbyBadgeUri(row.group, color, size, isBadge))
      const verticalOrigin = Cesium.VerticalOrigin?.CENTER != null
        ? Cesium.VerticalOrigin.CENTER : Cesium.VerticalOrigin.BOTTOM
      const offsetY = isBadge ? -(Math.round(size / 2) + 6) : -12
      viewer.entities.add({
        id, name, position,
        billboard: {
          image: images.get(imageKey), width: size, height: size, verticalOrigin,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        ...(Cesium.Cartesian2 && {
          label: {
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            show: showDefault, text: name,
            font: '600 12px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
            ...(Cesium.Color?.WHITE && { fillColor: Cesium.Color.WHITE }),
            showBackground: true, ...(labelBg && { backgroundColor: labelBg }),
            backgroundPadding: new Cesium.Cartesian2(8, 5),
            pixelOffset: new Cesium.Cartesian2(0, offsetY),
            distanceDisplayCondition: range,
          },
        }),
      })
      ids.add(id)
      defaultShow.set(id, showDefault)
      defaultRange.set(id, range)
    }
  }
  overlay?.setNearby(overlayItems, rowId => notifyNearbyPick(viewer, rowId))
  nearbyByViewer.set(viewer, { ids, defaultShow, defaultRange, selection: null, overlay })

  const shouldFit = options.fit !== false
  if (shouldFit && points.length && viewer.camera?.flyToBoundingSphere && Cesium.BoundingSphere && Cesium.HeadingPitchRange) {
    const anchor = viewer.entities.getById(markerId)?.position?.getValue?.(viewer.clock?.currentTime)
    if (anchor) points.push(anchor)
    let bounds = Cesium.BoundingSphere.fromPoints(points)
    if (viewer.canvas?.clientWidth > 640 && Cesium.Transforms?.eastNorthUpToFixedFrame && Cesium.Matrix4?.multiplyByPoint) {
      const enu = Cesium.Transforms.eastNorthUpToFixedFrame(bounds.center)
      const shiftEast = Math.max(120, bounds.radius * 0.28)
      const shifted = Cesium.Matrix4.multiplyByPoint(enu, new Cesium.Cartesian3(shiftEast, 0, 0), new Cesium.Cartesian3())
      bounds = new Cesium.BoundingSphere(shifted, bounds.radius)
    }
    viewer.camera.flyToBoundingSphere(bounds, {
      duration: motionDuration(0.65),
      offset: new Cesium.HeadingPitchRange(viewer.camera.heading || 0, -Math.PI * 0.43, Math.max(950, bounds.radius * 3.1)),
    })
  }
  viewer.scene.requestRender()
}

export function focusNearbyMarker(viewer, Cesium, row) {
  if (!flyToPlace3D(viewer, Cesium, row)) return false
  const state = nearbyByViewer.get(viewer)
  highlightNearbyEntity(viewer, state, nearbyPrefix + row.id)
  viewer.scene.requestRender()
  return true
}

export function clearPlaceMarker(viewer) {
  clearReferenceLine(viewer)
  getPlaceOverlay(viewer)?.setAnchor(null)
  const removedMarker = viewer?.entities?.removeById(markerId)
  const removedLabel = viewer?.entities?.removeById(markerLabelId)
  if (removedMarker || removedLabel) viewer.scene.requestRender()
}

function drawReferenceLine(viewer, Cesium, place) {
  clearReferenceLine(viewer)
  if (!Array.isArray(place.reference_line) || place.reference_line.length < 2 ||
      place.reference_line.length > 100 || !place.reference_line.every(pair =>
        Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite) &&
        Math.abs(pair[0]) <= 180 && Math.abs(pair[1]) <= 90)) return
  const smooth = smoothPolylineCoords(place.reference_line, 5)
  const positions = Cesium.Cartesian3.fromDegreesArray(smooth.flat())
  const haloColor = colorWithAlpha(Cesium, '#0ea5e9', 0.24)
  const coreColor = colorWithAlpha(Cesium, '#38bdf8', 0.88)
  const outlineColor = colorWithAlpha(Cesium, '#082f49', 0.62)
  const coreMaterial = typeof Cesium.PolylineOutlineMaterialProperty === 'function'
    ? new Cesium.PolylineOutlineMaterialProperty({ color: coreColor, outlineColor, outlineWidth: 0.9 })
    : coreColor
  viewer.entities.add({
    id: referenceLineCasingId, name: place.name,
    polyline: { positions, width: 6.5, clampToGround: true, material: haloColor },
  })
  viewer.entities.add({
    id: referenceLineId, name: place.name,
    polyline: { positions, width: 2.2, clampToGround: true, material: coreMaterial },
  })
}

export function focusPlace(viewer, Cesium, place) {
  if (!flyToPlace3D(viewer, Cesium, place)) return false
  const { lon, lat } = place
  if (![lon, lat].every(Number.isFinite)) {
    clearPlaceMarker(viewer)
    return true
  }

  drawReferenceLine(viewer, Cesium, place)
  const overlay = getPlaceOverlay(viewer, Cesium)
  const text = place.place_name || place.name
  const position = Cesium.Cartesian3.fromDegrees(lon, lat)
  const isReference = place.reference_point === 'mapped_crossing'

  viewer.entities.removeById(markerId)
  viewer.entities.removeById(markerLabelId)

  if (overlay) {
    // Keep a lightweight anchor entity for BoundingSphere framing while DOM renders at native HiDPI.
    viewer.entities.add({ id: markerId, name: text, position })
    overlay.setAnchor({ position, text, isReference, accent: isReference ? '#38bdf8' : '#e11d48' })
  } else {
    const reticle = anchorReticleUri(isReference)
    const pill = glassLabelPillUri(text, isReference ? '#38bdf8' : '#e11d48')
    const centerOrigin = Cesium.VerticalOrigin?.CENTER != null
      ? Cesium.VerticalOrigin.CENTER : Cesium.VerticalOrigin.BOTTOM
    viewer.entities.add({
      id: markerId, name: text, position,
      billboard: {
        image: reticle, width: 34, height: 34, verticalOrigin: centerOrigin,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    })
    viewer.entities.add({
      id: markerLabelId, name: text, position,
      billboard: {
        image: pill.uri, width: pill.width, height: pill.height,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        ...(Cesium.Cartesian2 && { pixelOffset: new Cesium.Cartesian2(0, -22) }),
      },
    })
  }
  viewer.scene.requestRender()
  return true
}
