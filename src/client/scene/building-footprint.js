/**
 * scene/building-footprint.js — 3D roof contour fallback & rooftop height sampling.
 *
 * When geographic building polygons (OSM) are unavailable for a clicked structure,
 * radial surface probing detects the elevated roof cluster and fits a clean
 * minimum-area oriented bounding rectangle (4 crisp right-angle corners instead of
 * noisy jagged vertices). Also samples interior points of any polygon footprint so
 * exterior-wall clicks still locate the true rooftop elevation cleanly.
 */
import { offsetCartographic } from './selection.js'

const RADIAL_BEARINGS = 16
const RADIAL_STEPS_M = [4, 8, 12, 16, 20, 26, 32, 38, 46]
const MIN_BUILDING_HEIGHT_M = 4
const KX_M = 111320
const KY_M = 110540

function convexHull2D(pts) {
  if (pts.length <= 3) return pts
  const sorted = [...pts].sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]))
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper = []
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return [...lower, ...upper]
}

/** Fit a minimum-area oriented rectangle around `[x, y]` metre points, returning 4 `[x, y]` corners. */
export function orientedBoundingBox2D(points) {
  const hull = convexHull2D(points)
  if (hull.length < 3) return null
  let bestArea = Infinity
  let bestCorners = null
  for (let i = 0; i < hull.length; i += 1) {
    const [x1, y1] = hull[i]
    const [x2, y2] = hull[(i + 1) % hull.length]
    const len = Math.hypot(x2 - x1, y2 - y1)
    if (len < 1e-6) continue
    const ux = (x2 - x1) / len
    const uy = (y2 - y1) / len
    const vx = -uy
    const vy = ux
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
    for (const [px, py] of hull) {
      const pu = px * ux + py * uy
      const pv = px * vx + py * vy
      if (pu < minU) minU = pu
      if (pu > maxU) maxU = pu
      if (pv < minV) minV = pv
      if (pv > maxV) maxV = pv
    }
    const area = (maxU - minU) * (maxV - minV)
    if (area < bestArea) {
      bestArea = area
      bestCorners = [
        [minU * ux + minV * vx, minU * uy + minV * vy],
        [maxU * ux + minV * vx, maxU * uy + minV * vy],
        [maxU * ux + maxV * vx, maxU * uy + maxV * vy],
        [minU * ux + maxV * vx, minU * uy + maxV * vy],
      ]
    }
  }
  return bestCorners
}

/**
 * Pure helper: extract clean 16-ray edge distances from sampled surface heights.
 */
export function extractRadialBuildingRadii({
  roofHeightM,
  objectHeightM,
  samples,
  stepsM = RADIAL_STEPS_M,
  bearings = RADIAL_BEARINGS,
} = {}) {
  if (!Number.isFinite(roofHeightM) || !Number.isFinite(objectHeightM) || objectHeightM < MIN_BUILDING_HEIGHT_M) {
    return null
  }
  const list = Array.isArray(samples) ? samples : []
  if (list.length < bearings * stepsM.length) return null

  const dropThreshold = Math.max(4, Math.min(10, objectHeightM * 0.25))
  const cutoff = roofHeightM - dropThreshold
  const radii = []
  let validRays = 0

  for (let b = 0; b < bearings; b += 1) {
    const base = b * stepsM.length
    let lastRoofDist = stepsM[0]
    let edgeDist = null
    let sawValid = false
    for (let s = 0; s < stepsM.length; s += 1) {
      const h = list[base + s]
      const d = stepsM[s]
      if (typeof h !== 'number' || !Number.isFinite(h)) continue
      sawValid = true
      if (h >= cutoff) {
        lastRoofDist = d
      } else {
        edgeDist = s === 0 ? Math.max(3, d * 0.65) : (lastRoofDist + d) / 2
        break
      }
    }
    if (sawValid) validRays += 1
    radii.push(edgeDist ?? lastRoofDist)
  }

  if (validRays < Math.ceil(bearings * 0.5)) return null
  return radii
}

/** Fit an oriented rectangle ring (`[[lon, lat], ...]`) from radial roof edges so geometric fallback stays clean. */
export function buildRadialFootprintRing({ lon, lat, radii, bearings = RADIAL_BEARINGS } = {}) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || !Array.isArray(radii) || radii.length !== bearings) {
    return null
  }
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180))
  const ptsMeters = []
  for (let i = 0; i < bearings; i += 1) {
    const rad = (i * 2 * Math.PI) / bearings
    const r = Math.max(3, radii[i])
    ptsMeters.push([r * Math.sin(rad), r * Math.cos(rad)])
  }
  const rect = orientedBoundingBox2D(ptsMeters)
  if (!rect) return null
  const ring = rect.map(([dx, dy]) => [lon + dx / (KX_M * cosLat), lat + dy / KY_M])
  ring.push([ring[0][0], ring[0][1]])
  return ring
}

/** Sample interior points of any building ring to resolve true rooftop height even on exterior-wall clicks. */
export async function samplePolygonRoofRange({
  Cesium,
  heightService,
  ring,
  fallbackRoofM,
  fallbackGroundM,
  signal,
} = {}) {
  if (!Cesium?.Cartographic || typeof heightService?.sampleMany !== 'function' || !Array.isArray(ring) || ring.length < 4) {
    return { roofHeightM: fallbackRoofM, groundHeightM: fallbackGroundM }
  }
  const verts = ring.slice(0, -1)
  const cx = verts.reduce((s, p) => s + p[0], 0) / verts.length
  const cy = verts.reduce((s, p) => s + p[1], 0) / verts.length
  const targets = [[cx, cy]]
  const step = Math.max(1, Math.floor(verts.length / 4))
  for (let i = 0; i < verts.length && targets.length < 5; i += step) {
    targets.push([(cx + verts[i][0]) / 2, (cy + verts[i][1]) / 2])
  }
  try {
    const probes = targets.map(([x, y]) => new Cesium.Cartographic(Cesium.Math.toRadians(x), Cesium.Math.toRadians(y)))
    const res = await heightService.sampleMany(probes, { mode: 'surface', detailed: false, signal })
    const valid = (res?.values ?? []).map((v) => v?.height).filter((h) => typeof h === 'number' && Number.isFinite(h))
    const roofHeightM = valid.length ? Math.max(fallbackRoofM ?? -Infinity, ...valid) : fallbackRoofM
    return { roofHeightM, groundHeightM: fallbackGroundM }
  } catch {
    return { roofHeightM: fallbackRoofM, groundHeightM: fallbackGroundM }
  }
}

/** Fallback geometric footprint estimator when no OSM polygon is available. */
export async function estimateBuildingFootprint({
  Cesium,
  heightService,
  lon,
  lat,
  roofHeightM,
  objectHeightM,
  signal,
} = {}) {
  if (!Cesium?.Cartographic || typeof heightService?.sampleMany !== 'function') return null
  if (!Number.isFinite(roofHeightM) || !Number.isFinite(objectHeightM) || objectHeightM < MIN_BUILDING_HEIGHT_M) {
    return null
  }
  const probes = []
  for (let b = 0; b < RADIAL_BEARINGS; b += 1) {
    const bearingDeg = (b * 360) / RADIAL_BEARINGS
    for (const distM of RADIAL_STEPS_M) {
      const pt = offsetCartographic(lon, lat, bearingDeg, distM)
      if (!pt) return null
      probes.push(new Cesium.Cartographic(Cesium.Math.toRadians(pt.lon), Cesium.Math.toRadians(pt.lat)))
    }
  }
  try {
    const sampled = await heightService.sampleMany(probes, { mode: 'surface', detailed: false, signal })
    const values = Array.isArray(sampled?.values) ? sampled.values.map((v) => (typeof v?.height === 'number' ? v.height : null)) : []
    const effectiveRoof = Math.max(roofHeightM, ...values.slice(0, 4).filter((v) => typeof v === 'number'))
    const radii = extractRadialBuildingRadii({ roofHeightM: effectiveRoof, objectHeightM, samples: values })
    if (!radii) return null
    return { ring: buildRadialFootprintRing({ lon, lat, radii }), roofHeightM: effectiveRoof }
  } catch {
    return null
  }
}
