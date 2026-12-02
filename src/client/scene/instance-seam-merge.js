/**
 * scene/instance-seam-merge.js — deduplicate and merge same-class candidates
 * split across adjacent tiling windows (`clipped === true`).
 */
import { extractMaskPolygons } from './mask-contour.js'
import { sameFootprint } from './instance-overlap.js'
import { containsVisionPoint, ringCrossesItself } from './vision-geometry.js'

const MAX_GRID = 320

function boxesIntersect(a, b) {
  return a.left < b.left + b.width && b.left < a.left + a.width &&
    a.top < b.top + b.height && b.top < a.top + a.height
}

function shoelaceArea(points) {
  let sum = 0
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(sum) / 2
}

function pixelBBox(points) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const [x, y] of points) {
    if (x < left) left = x
    if (x > right) right = x
    if (y < top) top = y
    if (y > bottom) bottom = y
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

/**
 * True when two clipped polygons from different windows touch along an axis seam
 * with significant parallel overlap (e.g. one building split across two tiles).
 */
function touchesAcrossSeam(a, b, tol) {
  if (!a.clipped || !b.clipped || a.windowId === b.windowId) return false
  const overlapX = Math.max(0, Math.min(a.bbox.right, b.bbox.right) - Math.max(a.bbox.left, b.bbox.left))
  const overlapY = Math.max(0, Math.min(a.bbox.bottom, b.bbox.bottom) - Math.max(a.bbox.top, b.bbox.top))
  const gapX = Math.max(0, Math.max(a.bbox.left, b.bbox.left) - Math.min(a.bbox.right, b.bbox.right))
  const gapY = Math.max(0, Math.max(a.bbox.top, b.bbox.top) - Math.min(a.bbox.bottom, b.bbox.bottom))
  const minH = Math.min(a.bbox.height, b.bbox.height)
  const minW = Math.min(a.bbox.width, b.bbox.width)
  if (gapX <= tol && minH > 0 && overlapY >= 0.45 * minH) return true
  if (gapY <= tol && minW > 0 && overlapX >= 0.45 * minW) return true
  return false
}

function rasterMergePixels(polyA, polyB, unionBox) {
  const pad = 2
  const left = unionBox.left - pad
  const top = unionBox.top - pad
  const spanW = Math.max(4, unionBox.right - unionBox.left + pad * 2)
  const spanH = Math.max(4, unionBox.bottom - unionBox.top + pad * 2)
  // Merge at 1:1 pixel resolution only so large patches never get stair-stepped.
  if (Math.max(spanW, spanH) > MAX_GRID) return null
  const gw = Math.max(8, Math.ceil(spanW))
  const gh = Math.max(8, Math.ceil(spanH))
  const toGrid = (poly) => poly.map(([x, y]) => [x - left, y - top])
  const ga = toGrid(polyA)
  const gb = toGrid(polyB)
  const mask = new Uint8Array(gw * gh)
  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      const pt = [x + 0.5, y + 0.5]
      if (containsVisionPoint(ga, pt) || containsVisionPoint(gb, pt)) {
        mask[y * gw + x] = 1
      }
    }
  }
  const contours = extractMaskPolygons(mask, gw, gh, { normalize: false, minPixels: 6, maxVertices: 48 })
  if (contours.length !== 1) return null
  const merged = contours[0].polygon.map(([gx, gy]) => [left + gx, top + gy])
  if (merged.length < 3 || ringCrossesItself(merged)) return null
  return merged
}

function buildMergedCandidate(existing, candidate, source) {
  const unionBox = {
    left: Math.min(existing.bbox.left, candidate.bbox.left),
    top: Math.min(existing.bbox.top, candidate.bbox.top),
    right: Math.max(existing.bbox.right, candidate.bbox.right),
    bottom: Math.max(existing.bbox.bottom, candidate.bbox.bottom),
  }
  const pixels = rasterMergePixels(existing.pixels, candidate.pixels, unionBox)
  if (!pixels || typeof source?.lonLat !== 'function') return null
  const ring = []
  let sumLon = 0
  let sumLat = 0
  for (const [x, y] of pixels) {
    const pt = source.lonLat(x, y)
    if (!pt || !Number.isFinite(pt.lon) || !Number.isFinite(pt.lat)) return null
    ring.push([pt.lon, pt.lat])
    sumLon += pt.lon
    sumLat += pt.lat
  }
  if (ring.length < 3) return null
  return {
    ...existing,
    pixels,
    bbox: pixelBBox(pixels),
    areaPx: shoelaceArea(pixels),
    ring,
    centroid: { lon: sumLon / ring.length, lat: sumLat / ring.length },
    clipped: false,
    windowId: `${existing.windowId}+${candidate.windowId}`,
  }
}

/**
 * Insert or merge `candidate` into `kept`.
 * Returns `'kept' | 'duplicate' | 'merged'`.
 */
export function mergeSeamCandidates(kept, candidate, { duplicateOverlap = 0.55, cutTolerancePx = 1.5, source = null } = {}) {
  let duplicateIndex = -1
  for (let index = 0; index < kept.length; index += 1) {
    const existing = kept[index]
    if (existing.classKey !== candidate.classKey) continue
    if (boxesIntersect(existing.bbox, candidate.bbox) && sameFootprint(existing, candidate, duplicateOverlap)) {
      duplicateIndex = index
      break
    }
  }
  if (duplicateIndex >= 0) {
    const existing = kept[duplicateIndex]
    const replace = (existing.clipped === true && candidate.clipped !== true) ||
      (existing.clipped === candidate.clipped && candidate.areaPx > existing.areaPx)
    if (replace) kept[duplicateIndex] = candidate
    return 'duplicate'
  }

  const tol = Math.max(6, cutTolerancePx * 4)
  if (candidate.clipped === true && source) {
    for (let index = 0; index < kept.length; index += 1) {
      const existing = kept[index]
      if (existing.classKey !== candidate.classKey) continue
      if (!touchesAcrossSeam(existing, candidate, tol)) continue
      const merged = buildMergedCandidate(existing, candidate, source)
      if (merged) {
        kept[index] = merged
        return 'merged'
      }
    }
  }

  kept.push(candidate)
  return 'kept'
}
