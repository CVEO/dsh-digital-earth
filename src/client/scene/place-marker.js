import { flyToPlace3D } from './fly-target.js'
import { motionDuration } from './motion.js'
import { nearbyAppearance } from '../nearby-appearance.js'

const markerId = 'digital-earth-selected-place'
const referenceLineId = 'digital-earth-place-reference-line'
const nearbyByViewer = new WeakMap()

function clearReferenceLine(viewer) {
  if (viewer?.entities?.removeById(referenceLineId)) viewer.scene.requestRender()
}

export function showNearbyMarkers(viewer, Cesium, rows = []) {
  if (!viewer?.entities || !Cesium || viewer.isDestroyed?.()) return
  const state = nearbyByViewer.get(viewer)
  for (const id of state?.ids ?? []) viewer.entities.removeById(id)
  const ids = new Set(), images = new Map(), points = []
  const nameRange = Cesium.DistanceDisplayCondition && new Cesium.DistanceDisplayCondition(0, 1550)
  for (const row of rows) {
    if (!row.id || !Number.isFinite(row.lon) || !Number.isFinite(row.lat) ||
        Math.abs(row.lon) > 180 || Math.abs(row.lat) > 90) continue
    const id = 'digital-earth-nearby:' + row.id
    if (ids.has(id)) continue
    const { color } = nearbyAppearance(row.group)
    if (!images.has(color)) images.set(color,
      new Cesium.PinBuilder().fromColor(Cesium.Color.fromCssColorString(color), 30))
    const position = Cesium.Cartesian3.fromDegrees(row.lon, row.lat)
    points.push(position)
    const name = row.name || row.id
    const showName = Boolean(nameRange && row.name && ['company', 'industrial'].includes(row.group))
    const anchor = { verticalOrigin: Cesium.VerticalOrigin.BOTTOM, heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY }
    viewer.entities.add({
      id, name, position,
      billboard: { ...anchor, image: images.get(color) },
      ...(showName && { label: { ...anchor, text: name, font: '500 12px system-ui, sans-serif',
        showBackground: true, pixelOffset: new Cesium.Cartesian2(0, -34), distanceDisplayCondition: nameRange } }),
    })
    ids.add(id)
  }
  nearbyByViewer.set(viewer, { ids, nameRange, selection: null })
  if (points.length && viewer.camera?.flyToBoundingSphere && Cesium.BoundingSphere && Cesium.HeadingPitchRange) {
    const anchor = viewer.entities.getById(markerId)?.position?.getValue?.(viewer.clock?.currentTime)
    if (anchor) points.push(anchor)
    const bounds = Cesium.BoundingSphere.fromPoints(points)
    viewer.camera.flyToBoundingSphere(bounds, { duration: motionDuration(0.65),
      offset: new Cesium.HeadingPitchRange(viewer.camera.heading || 0, -Math.PI * 0.43, Math.max(850, bounds.radius * 3)) })
  }
  viewer.scene.requestRender()
}

export function focusNearbyMarker(viewer, Cesium, row) {
  if (!flyToPlace3D(viewer, Cesium, row)) return false
  const state = nearbyByViewer.get(viewer)
  const previous = state?.selection && viewer.entities.getById(state.selection)
  if (previous) {
    previous.billboard.scale = 1
    if (previous.label) previous.label.distanceDisplayCondition = state.nameRange
  }
  const id = 'digital-earth-nearby:' + row.id
  const current = viewer.entities.getById(id)
  if (current) {
    current.billboard.scale = 1.45
    if (current.label) current.label.distanceDisplayCondition = undefined
    state.selection = id
  }
  viewer.scene.requestRender()
  return true
}

export function clearPlaceMarker(viewer) {
  clearReferenceLine(viewer)
  if (viewer?.entities?.removeById(markerId)) viewer.scene.requestRender()
}

export function focusPlace(viewer, Cesium, place) {
  if (!flyToPlace3D(viewer, Cesium, place)) return false
  const { lon, lat } = place
  if (![lon, lat].every(Number.isFinite)) {
    clearPlaceMarker(viewer)
    return true
  }

  clearReferenceLine(viewer)
  if (Array.isArray(place.reference_line) && place.reference_line.length >= 2 &&
      place.reference_line.length <= 100 && place.reference_line.every(pair =>
        Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite) &&
        Math.abs(pair[0]) <= 180 && Math.abs(pair[1]) <= 90)) {
    viewer.entities.add({ id: referenceLineId, name: place.name, polyline: {
      positions: Cesium.Cartesian3.fromDegreesArray(place.reference_line.flat()),
      width: 4, clampToGround: true, material: Cesium.Color.fromCssColorString('#00dbe1'),
    } })
  }
  const text = place.place_name || place.name
  const position = Cesium.Cartesian3.fromDegrees(lon, lat)
  const isReference = place.reference_point === 'mapped_crossing'
  const marker = viewer.entities.getById(markerId)
  if (marker) {
    marker.position = position
    marker.name = text
    marker.label.text = text
    marker.billboard.show = !isReference
    marker.point.show = isReference
  } else {
    const size = 40
    const anchored = {
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    }
    viewer.entities.add({
      id: markerId,
      name: text,
      position,
      billboard: {
        ...anchored,
        show: !isReference,
        image: new Cesium.PinBuilder().fromText('●', Cesium.Color.fromCssColorString('#c82d3e'), size),
      },
      point: { ...anchored, show: isReference, pixelSize: 12, color: Cesium.Color.fromCssColorString('#c82d3e'),
        outlineColor: Cesium.Color.WHITE, outlineWidth: 2 },
      label: {
        ...anchored,
        text,
        font: '600 13px system-ui, sans-serif',
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('#171d2b').withAlpha(0.94),
        backgroundPadding: new Cesium.Cartesian2(9, 6),
        pixelOffset: new Cesium.Cartesian2(0, -size - 4),
      },
    })
  }
  viewer.scene.requestRender()
  return true
}
