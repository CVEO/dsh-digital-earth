/**
 * scene/extraction-frame.js — visual preview & active-scan framing on the globe.
 *
 * Shows the user *which* ground block will be extracted before they click Run
 * (keeping the current heading in viewport mode instead of spinning north-up),
 * and keeps the exact extraction boundary + active scanning window visible
 * while tiled VLM / ONNX calls run.
 */
const EARTH_RADIUS_M = 6378137
const METERS_PER_DEGREE = (Math.PI / 180) * EARTH_RADIUS_M
const DEFAULT_FOV = Math.PI / 3
const NARROW_ORTHO_FOV = (26 * Math.PI) / 180
const TILTED_PITCH_RAD = (-78 * Math.PI) / 180
const MIN_CAMERA_HEIGHT = 80
const MAX_CAMERA_HEIGHT = 6000

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const clamp = (value, low, high) => (value < low ? low : value > high ? high : value)
const toDeg = (rad) => (rad * 180) / Math.PI

function pickGroundDeg(viewer, Cesium, cssX, cssY) {
  const scene = viewer?.scene
  if (!scene || typeof Cesium?.Cartesian2 !== 'function' || typeof Cesium?.Cartographic?.fromCartesian !== 'function') return null
  const pos = new Cesium.Cartesian2(cssX, cssY)
  const tryRead = (fn) => {
    try {
      const cart = fn()
      const c = cart ? Cesium.Cartographic.fromCartesian(cart) : null
      if (!c || !isNumber(c.longitude) || !isNumber(c.latitude)) return null
      return { lon: toDeg(c.longitude), lat: toDeg(c.latitude), height: isNumber(c.height) ? c.height : 0 }
    } catch { return null }
  }
  return (scene.pickPositionSupported === true ? tryRead(() => scene.pickPosition(pos)) : null)
    ?? tryRead(() => {
      const ray = viewer.camera?.getPickRay?.(pos)
      return ray ? scene.globe?.pick?.(ray, scene) : null
    })
    ?? tryRead(() => viewer.camera?.pickEllipsoid?.(pos, scene.globe?.ellipsoid))
}

function viewHalfTangents(camera, cssW, cssH, fovOverride = null) {
  const frustum = camera?.frustum
  const fov = isNumber(fovOverride) ? fovOverride
    : (isNumber(frustum?.fov) && frustum.fov > 0.1 && frustum.fov < Math.PI - 0.1 ? frustum.fov : DEFAULT_FOV)
  const aspect = isNumber(frustum?.aspectRatio) && frustum.aspectRatio > 0 ? frustum.aspectRatio : (cssH > 0 ? cssW / cssH : 1)
  const half = fov / 2
  return aspect > 1
    ? { tanX: Math.tan(half), tanY: Math.tan(half) / aspect }
    : { tanX: Math.tan(half) * aspect, tanY: Math.tan(half) }
}

function spanMeters(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return null
  const dist = (a, b) => {
    const meanLat = ((a[1] + b[1]) * Math.PI) / 360
    return Math.hypot((b[0] - a[0]) * METERS_PER_DEGREE * Math.cos(meanLat), (b[1] - a[1]) * METERS_PER_DEGREE)
  }
  return { widthM: Math.round(dist(ring[0], ring[1])), heightM: Math.round(dist(ring[1], ring[2])) }
}

function rotatedRectRing(centerLon, centerLat, halfW, halfH, heading) {
  const cosLat = Math.max(0.1, Math.cos((centerLat * Math.PI) / 180))
  const cosH = Math.cos(heading || 0)
  const sinH = Math.sin(heading || 0)
  const corner = (sx, sy) => {
    const eastM = sx * halfW * cosH + sy * halfH * sinH
    const northM = -sx * halfW * sinH + sy * halfH * cosH
    return [centerLon + eastM / (METERS_PER_DEGREE * cosLat), centerLat + northM / METERS_PER_DEGREE]
  }
  return [corner(-1, 1), corner(1, 1), corner(1, -1), corner(-1, -1)]
}

/** Four ground [lon, lat] corners of a device-pixel rect in a captured frame. */
export function rectCornersLonLat(source, rect) {
  if (!source || typeof source.lonLat !== 'function' || !rect) return null
  const left = Number(rect.left)
  const top = Number(rect.top)
  const right = left + Math.max(1, Number(rect.width)) - 1
  const bottom = top + Math.max(1, Number(rect.height)) - 1
  const pts = [[left, top], [right, top], [right, bottom], [left, bottom]].map(([x, y]) => source.lonLat(x, y))
  if (pts.some((p) => !p || !isNumber(p.lon) || !isNumber(p.lat))) return null
  return pts.map((p) => [p.lon, p.lat])
}

export function bboxToRing(bbox) {
  if (!bbox || ![bbox.west, bbox.south, bbox.east, bbox.north].every(isNumber)) return null
  return [[bbox.west, bbox.north], [bbox.east, bbox.north], [bbox.east, bbox.south], [bbox.west, bbox.south]]
}

/** Estimate the ground ring + size that `captureOrtho` will frame right now. */
export function estimateExtractionPreview(viewer, Cesium, { scope = 'view', aoi = null, narrowFov = false } = {}) {
  if (!viewer || !Cesium || viewer.isDestroyed?.()) return null
  if (scope === 'aoi') {
    const ring = Array.isArray(aoi?.ring) && aoi.ring.length >= 3 ? aoi.ring : bboxToRing(aoi?.bbox)
    if (!ring) return null
    const dims = spanMeters(ring.slice(0, 4))
    return dims ? { ring, ...dims, tilted: false, mode: 'aoi' } : null
  }
  const camera = viewer.camera
  const canvas = viewer.canvas
  if (!camera || !canvas) return null
  const cssW = Math.max(1, canvas.clientWidth || canvas.width || 0)
  const cssH = Math.max(1, canvas.clientHeight || canvas.height || 0)
  if (cssW < 32 || cssH < 32) return null
  const pitch = camera.pitch
  const tilted = isNumber(pitch) ? pitch > TILTED_PITCH_RAD : false
  const curFov = isNumber(camera?.frustum?.fov) ? camera.frustum.fov : DEFAULT_FOV
  if (!tilted && !narrowFov) {
    const padX = cssW * 0.015
    const padY = cssH * 0.015
    const corners = [[padX, padY], [cssW - padX, padY], [cssW - padX, cssH - padY], [padX, cssH - padY]]
      .map(([x, y]) => pickGroundDeg(viewer, Cesium, x, y))
    if (corners.every(Boolean)) {
      const ring = corners.map((c) => [c.lon, c.lat])
      const dims = spanMeters(ring)
      if (dims && dims.widthM > 0 && dims.heightM > 0) return { ring, ...dims, tilted: false, mode: 'view' }
    }
  }
  const carto = camera.positionCartographic
  const camAlt = isNumber(carto?.height) ? carto.height : MIN_CAMERA_HEIGHT
  const centre = pickGroundDeg(viewer, Cesium, cssW / 2, cssH / 2)
    ?? (isNumber(carto?.longitude) && isNumber(carto?.latitude) ? { lon: toDeg(carto.longitude), lat: toDeg(carto.latitude), height: 0 } : null)
  if (!centre) return null
  let agl = Math.max(MIN_CAMERA_HEIGHT, camAlt - (centre.height || 0))
  let targetFov = curFov
  if (narrowFov && curFov > NARROW_ORTHO_FOV + 0.05) {
    const scaled = Math.round(agl * (Math.tan(curFov / 2) / Math.tan(NARROW_ORTHO_FOV / 2)))
    if (Number.isFinite(scaled) && scaled <= MAX_CAMERA_HEIGHT) { agl = scaled; targetFov = NARROW_ORTHO_FOV }
  }
  const { tanX, tanY } = viewHalfTangents(camera, cssW, cssH, targetFov)
  const inset = 0.985
  const ring = rotatedRectRing(centre.lon, centre.lat, agl * tanX * inset, agl * tanY * inset, camera.heading || 0)
  const dims = spanMeters(ring)
  return dims ? { ring, ...dims, tilted, mode: 'view' } : null
}

function ensureDataSource(viewer, Cesium) {
  if (!viewer?.dataSources?.add || typeof Cesium?.CustomDataSource !== 'function') return null
  const ds = new Cesium.CustomDataSource('mv-extraction-frame')
  try {
    const added = viewer.dataSources.add(ds)
    return added && typeof added.then === 'function' ? ds : (added || ds)
  } catch {
    return null
  }
}

function addFrameEntity(targetEntities, Cesium, ring, { cssColor, fillAlpha, width, dashed }) {
  if (!targetEntities?.add || !Array.isArray(ring) || ring.length < 3) return null
  if (typeof Cesium?.Cartesian3?.fromDegreesArray !== 'function' || typeof Cesium?.Color?.fromCssColorString !== 'function') return null
  const open = ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring
  const closed = [...open, open[0]]
  const positions = Cesium.Cartesian3.fromDegreesArray(open.flatMap(([x, y]) => [x, y]))
  const linePositions = Cesium.Cartesian3.fromDegreesArray(closed.flatMap(([x, y]) => [x, y]))
  const color = Cesium.Color.fromCssColorString(cssColor)
  const material = dashed && typeof Cesium.PolylineDashMaterialProperty === 'function'
    ? new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.95), dashLength: 14 })
    : color.withAlpha(0.95)
  const classificationType = Cesium?.ClassificationType?.BOTH
  return targetEntities.add({
    ...(fillAlpha > 0 ? {
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(positions),
        material: color.withAlpha(fillAlpha),
        ...(classificationType !== undefined ? { classificationType } : {}),
      },
    } : {}),
    polyline: { positions: linePositions, width, clampToGround: true, material },
  })
}

export function createExtractionFrame() {
  let owner = null
  let source = null
  function clear() {
    if (owner && !owner.isDestroyed?.()) {
      if (source) {
        try { source.entities?.removeAll?.() } catch { /* ignore */ }
        try { owner.dataSources?.remove?.(source, true) } catch { /* ignore */ }
      }
      owner.scene?.requestRender?.()
    }
    source = null
    owner = null
  }
  function showPreview(viewer, Cesium, options) {
    clear()
    const est = estimateExtractionPreview(viewer, Cesium, options)
    if (!est) return null
    const ds = ensureDataSource(viewer, Cesium)
    if (ds?.entities) {
      owner = viewer
      source = ds
      const outer = addFrameEntity(ds.entities, Cesium, est.ring, { cssColor: '#38bdf8', fillAlpha: 0.04, width: 2.5, dashed: true })
      if (outer) viewer.scene?.requestRender?.()
      else clear()
    }
    return { widthM: est.widthM, heightM: est.heightM, tilted: est.tilted, mode: est.mode }
  }
  function showActive(viewer, Cesium, captureRing, tileRing = null, liveFeatures = null) {
    clear()
    if (!Array.isArray(captureRing) || captureRing.length < 3) return
    const ds = ensureDataSource(viewer, Cesium)
    if (!ds?.entities) return
    owner = viewer
    source = ds
    if (Array.isArray(liveFeatures) && liveFeatures.length > 0) {
      for (const feat of liveFeatures.slice(-120)) {
        const ring = feat?.geometry?.coordinates?.[0]
        if (!Array.isArray(ring) || ring.length < 3) continue
        const hex = /^#[0-9a-f]{6}$/i.test(feat?.properties?.color) ? feat.properties.color : '#38bdf8'
        addFrameEntity(ds.entities, Cesium, ring, { cssColor: hex, fillAlpha: 0.14, width: 2, dashed: false })
      }
    }
    const outer = addFrameEntity(ds.entities, Cesium, captureRing, { cssColor: '#38bdf8', fillAlpha: 0.04, width: 3, dashed: false })
    const tile = Array.isArray(tileRing) && tileRing.length >= 3
      ? addFrameEntity(ds.entities, Cesium, tileRing, { cssColor: '#f59e0b', fillAlpha: 0.08, width: 2.5, dashed: true })
      : null
    if (outer || tile) viewer.scene?.requestRender?.()
    else clear()
  }
  return { showPreview, showActive, clear }
}
