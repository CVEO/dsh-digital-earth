import { readObjectPosition, surfaceReadAt } from './content-use.js'
/**
 * scene/screen-coords.js — photogrammetry-grade screen-to-WGS84 sampling,
 * viewport corner projection, ground sampling distance (GSD), and blank-frame
 * detection for Agent tools (`earth_scene action=pick` and `earth_capture`).
 *
 * Coordinate conventions:
 * - Normalized screen coordinates (u, v) live in [0, 1] x [0, 1] with (0, 0) at
 *   top-left and (1, 1) at bottom-right of the rendered viewport / screenshot.
 * - Cesium's picking APIs expect CSS pixels in [0, clientWidth - 1] x
 *   [0, clientHeight - 1] (Cesium internally multiplies by resolutionScale).
 *   Mapping u -> u * (width - 1) keeps boundary rays (u = 1 or v = 1) inside
 *   the valid depth buffer so corner picks do not fall off the right/bottom edge.
 * - All heights are WGS84 ellipsoidal meters (`height_reference: 'ellipsoid'`).
 */

const RAD_TO_DEG = 180 / Math.PI
const MIN_HEIGHT_M = -11000
const MAX_HEIGHT_M = 10000000

const roundCoord = (value) => Math.round(value * 1e7) / 1e7
const roundHeight = (value) => Math.round(value * 1e2) / 1e2
const roundGsd = (value) => Math.round(value * 1e4) / 1e4
const finiteNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** CSS pixel dimensions of the Cesium canvas, or null when not laid out. */
export function canvasCssSize(viewer, { requireLayout = false } = {}) {
  const canvas = viewer?.canvas
  if (!canvas) return null
  const cw = finiteNumber(canvas.clientWidth)
  const ch = finiteNumber(canvas.clientHeight)
  if (cw !== null && ch !== null && cw >= 2 && ch >= 2) {
    return { width: cw, height: ch }
  }
  if (requireLayout) return null
  const scale = finiteNumber(viewer?.resolutionScale)
  const div = scale !== null && scale > 0 ? scale : 1
  const pw = finiteNumber(canvas.width)
  const ph = finiteNumber(canvas.height)
  if (pw !== null && ph !== null && pw >= 2 && ph >= 2) {
    const width = pw / div
    const height = ph / div
    if (width >= 2 && height >= 2) return { width, height }
  }
  return null
}

/** Clamp normalized (u, v) into [0, 1] and map to Cesium CSS pixel coordinates. */
export function normalizedToCssPosition(Cesium, size, u, v) {
  const cu = Math.min(1, Math.max(0, Number(u)))
  const cv = Math.min(1, Math.max(0, Number(v)))
  const x = cu * Math.max(0, size.width - 1)
  const y = cv * Math.max(0, size.height - 1)
  return new Cesium.Cartesian2(x, y)
}

/** Convert a Cesium Cartesian3 to validated WGS84 { lon, lat, height }, or null. */
export function cartesianToWgs84(viewer, Cesium, cartesian) {
  if (!cartesian) return null
  const cx = finiteNumber(cartesian.x)
  const cy = finiteNumber(cartesian.y)
  const cz = finiteNumber(cartesian.z)
  if (cx === null || cy === null || cz === null) return null
  // Reject degenerate earth-center (0, 0, 0) vectors from uninitialized depth buffers.
  if (cx === 0 && cy === 0 && cz === 0) return null
  let carto = null
  try {
    if (typeof Cesium?.Cartographic?.fromCartesian === 'function') {
      carto = Cesium.Cartographic.fromCartesian(cartesian)
    } else if (typeof viewer?.scene?.globe?.ellipsoid?.cartesianToCartographic === 'function') {
      carto = viewer.scene.globe.ellipsoid.cartesianToCartographic(cartesian)
    }
  } catch {
    carto = null
  }
  const lonRad = finiteNumber(carto?.longitude)
  const latRad = finiteNumber(carto?.latitude)
  if (lonRad === null || latRad === null) return null
  const heightRaw = finiteNumber(carto?.height)
  if (heightRaw !== null && (heightRaw < MIN_HEIGHT_M || heightRaw > MAX_HEIGHT_M)) return null
  return {
    lon: roundCoord(lonRad * RAD_TO_DEG),
    lat: roundCoord(latRad * RAD_TO_DEG),
    height: heightRaw === null ? null : roundHeight(heightRaw),
  }
}

/**
 * Horizontal surface distance in meters between two ECEF Cartesian3 points by
 * projecting (b - a) onto the local tangent plane at the midpoint. This removes
 * vertical elevation jumps (e.g. a roof edge next to street level) from GSD.
 */
function horizontalDistanceMeters(a, b) {
  if (!a || !b) return null
  const dx = b.x - a.x
  const dy = b.y - a.y
  const dz = b.z - a.z
  const distSq = dx * dx + dy * dy + dz * dz
  if (!Number.isFinite(distSq) || distSq <= 0) return null
  const mx = (a.x + b.x) * 0.5
  const my = (a.y + b.y) * 0.5
  const mz = (a.z + b.z) * 0.5
  const mLen = Math.hypot(mx, my, mz)
  if (!Number.isFinite(mLen) || mLen === 0) return finiteNumber(Math.sqrt(distSq))
  const radial = (dx * mx + dy * my + dz * mz) / mLen
  const horizSq = Math.max(0, distSq - radial * radial)
  return finiteNumber(Math.sqrt(horizSq))
}

/**
 * Sample a single CSS screen position into 3D world space with provenance:
 * 1. `surface`: depth-buffer pickPosition (3D Tiles / 3DGS / rendered surface)
 * 2. `terrain`: globe.pick(ray) (terrain / globe surface)
 * 3. `ellipsoid`: camera.pickEllipsoid (smooth WGS84 ellipsoid fallback)
 * 4. `none`: ray missed the globe (sky)
 */
export function sampleCssPosition(viewer, Cesium, position, read = surfaceReadAt(viewer, position, undefined, false)) {
  if (!viewer || !Cesium || !position) {
    return { cartesian: null, point: null, hit_source: 'none' }
  }
  const scene = viewer.scene
  const camera = viewer.camera
  if (!scene || !camera) {
    return { cartesian: null, point: null, hit_source: 'none' }
  }

  try {
    const picked = readObjectPosition(viewer, position, read)
    const wgs = cartesianToWgs84(viewer, Cesium, picked)
    if (wgs !== null) return { cartesian: picked, point: wgs, hit_source: 'surface' }
  } catch {
    // fall through to terrain / ellipsoid
  }
  if (read.access === 'target') return { cartesian: null, point: null, hit_source: 'none' }

  try {
    const ray = typeof camera.getPickRay === 'function' ? camera.getPickRay(position) : null
    const terrainHit = ray && typeof scene.globe?.pick === 'function' ? scene.globe.pick(ray, scene) : null
    const wgs = cartesianToWgs84(viewer, Cesium, terrainHit)
    if (wgs !== null) return { cartesian: terrainHit, point: wgs, hit_source: 'terrain' }
  } catch {
    // fall through to ellipsoid
  }

  try {
    const ellipHit = typeof camera.pickEllipsoid === 'function'
      ? camera.pickEllipsoid(position, scene.globe?.ellipsoid)
      : null
    const wgs = cartesianToWgs84(viewer, Cesium, ellipHit)
    if (wgs !== null) return { cartesian: ellipHit, point: wgs, hit_source: 'ellipsoid' }
  } catch {
    // sky miss
  }

  return { cartesian: null, point: null, hit_source: 'none' }
}

/** Sample a normalized screen coordinate (u, v) in [0, 1]^2. */
export function sampleNormalizedScreenPoint(viewer, Cesium, u, v) {
  const size = canvasCssSize(viewer)
  if (!size || !Cesium || typeof Cesium.Cartesian2 !== 'function') {
    return { position: null, cartesian: null, point: null, hit_source: 'none' }
  }
  const position = normalizedToCssPosition(Cesium, size, u, v)
  const sampled = sampleCssPosition(viewer, Cesium, position)
  return { position, ...sampled }
}

/**
 * Compute viewport corner coordinates, bounding rectangle, and center ground
 * sampling distance (meters per output image pixel) for the current frame.
 */
export function viewportGeoMetadata(viewer, Cesium, outputWidth, outputHeight) {
  const size = canvasCssSize(viewer)
  if (!size || !Cesium || typeof Cesium.Cartesian2 !== 'function') {
    return {
      center: null,
      corners_wgs84: null,
      view_rectangle: null,
      ground_resolution_m_per_px: null,
    }
  }

  const centerSample = sampleNormalizedScreenPoint(viewer, Cesium, 0.5, 0.5)
  const center = centerSample.point ? { ...centerSample.point } : null

  const cornerSpec = [
    ['nw', 0, 0],
    ['ne', 1, 0],
    ['se', 1, 1],
    ['sw', 0, 1],
  ]
  const corners = {}
  const validCorners = []
  for (const [key, u, v] of cornerSpec) {
    const sample = sampleNormalizedScreenPoint(viewer, Cesium, u, v)
    if (sample.point) {
      corners[key] = { ...sample.point, hit_source: sample.hit_source }
      validCorners.push(sample.point)
    } else {
      corners[key] = null
    }
  }
  const cornersWgs84 = validCorners.length > 0 ? corners : null

  let viewRectangle = null
  if (validCorners.length === 4) {
    const lons = validCorners.map((p) => p.lon)
    const lats = validCorners.map((p) => p.lat)
    const west = Math.min(...lons)
    const east = Math.max(...lons)
    const south = Math.min(...lats)
    const north = Math.max(...lats)
    // Only use direct corner min/max when not crossing the antimeridian.
    if (east - west <= 180 && east > west && north > south) {
      viewRectangle = { west, south, east, north }
    }
  }
  if (viewRectangle === null && typeof viewer?.camera?.computeViewRectangle === 'function') {
    try {
      const rect = viewer.camera.computeViewRectangle(viewer.scene?.globe?.ellipsoid)
      const w = finiteNumber(rect?.west)
      const s = finiteNumber(rect?.south)
      const e = finiteNumber(rect?.east)
      const n = finiteNumber(rect?.north)
      if (w !== null && s !== null && e !== null && n !== null) {
        const west = roundCoord(w * RAD_TO_DEG)
        const south = roundCoord(s * RAD_TO_DEG)
        const east = roundCoord(e * RAD_TO_DEG)
        const north = roundCoord(n * RAD_TO_DEG)
        if (east > west && north > south && east - west <= 180) {
          viewRectangle = { west, south, east, north }
        }
      }
    } catch {
      viewRectangle = null
    }
  }

  // Output-image GSD at viewport center using 3D Euclidean surface distance over
  // a small symmetric central stencil (independent of camera heading).
  const outW = finiteNumber(outputWidth) && outputWidth >= 2 ? outputWidth : size.width
  const outH = finiteNumber(outputHeight) && outputHeight >= 2 ? outputHeight : size.height
  const du = Math.min(0.05, Math.max(4 / size.width, 0.005))
  const dv = Math.min(0.05, Math.max(4 / size.height, 0.005))
  const left = sampleNormalizedScreenPoint(viewer, Cesium, 0.5 - du, 0.5)
  const right = sampleNormalizedScreenPoint(viewer, Cesium, 0.5 + du, 0.5)
  const top = sampleNormalizedScreenPoint(viewer, Cesium, 0.5, 0.5 - dv)
  const bottom = sampleNormalizedScreenPoint(viewer, Cesium, 0.5, 0.5 + dv)

  const gsdSamples = []
  if (left.cartesian && right.cartesian) {
    const distX = horizontalDistanceMeters(left.cartesian, right.cartesian)
    const spanPxX = 2 * du * (outW - 1)
    if (distX !== null && distX > 0 && spanPxX > 0) gsdSamples.push(distX / spanPxX)
  }
  if (top.cartesian && bottom.cartesian) {
    const distY = horizontalDistanceMeters(top.cartesian, bottom.cartesian)
    const spanPxY = 2 * dv * (outH - 1)
    if (distY !== null && distY > 0 && spanPxY > 0) gsdSamples.push(distY / spanPxY)
  }
  let gsd = null
  if (gsdSamples.length === 2) {
    gsd = roundGsd(Math.sqrt(gsdSamples[0] * gsdSamples[1]))
  } else if (gsdSamples.length === 1) {
    gsd = roundGsd(gsdSamples[0])
  }

  return {
    center,
    corners_wgs84: cornersWgs84,
    view_rectangle: viewRectangle,
    ground_resolution_m_per_px: gsd,
  }
}

/**
 * Fast low-cost check for an all-black rendered frame (common when WebGL is
 * throttled in a background window or hidden tab with preserveDrawingBuffer=false).
 * Samples an 8x8 grid; returns true only when pixel data is readable and every
 * sampled RGB channel is 0.
 */
export function isBlankCanvasFrame(context, width, height) {
  if (!context || typeof context.getImageData !== 'function') return false
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 8 || height < 8) return false
  const cols = 8
  const rows = 8
  try {
    for (let r = 0; r < rows; r += 1) {
      const y = Math.min(height - 1, Math.floor(((r + 0.5) / rows) * height))
      for (let c = 0; c < cols; c += 1) {
        const x = Math.min(width - 1, Math.floor(((c + 0.5) / cols) * width))
        const data = context.getImageData(x, y, 1, 1)?.data
        if (!data || data.length < 3) return false
        if (data[0] > 0 || data[1] > 0 || data[2] > 0) return false
      }
    }
    return true
  } catch {
    return false
  }
}
