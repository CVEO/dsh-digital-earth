/**
 * scene/mask-contour.js — binary mask boundary tracing and polygon vectorization.
 *
 * Pure JS (zero external dependencies, runs in Node tests and browser workers).
 * Traces exterior connected components via Moore-Neighbor tracing and reduces
 * dense pixel perimeters to compact, non-self-intersecting polygon rings.
 */
import { ringCrossesItself, simplifyRingToLimit } from './vision-geometry.js'

// Clockwise 8-connected Moore neighborhood starting from West (-1, 0).
const DX = [-1, -1, 0, 1, 1, 1, 0, -1]
const DY = [0, -1, -1, -1, 0, 1, 1, 1]

function floodComponent(mask, visited, queue, width, height, startIdx) {
  let head = 0
  let tail = 0
  queue[tail++] = startIdx
  visited[startIdx] = 1
  let minIdx = startIdx
  let minY = Math.floor(startIdx / width)
  let minX = startIdx - minY * width
  while (head < tail) {
    const idx = queue[head++]
    const y = Math.floor(idx / width)
    const x = idx - y * width
    if (y < minY || (y === minY && x < minX)) {
      minY = y
      minX = x
      minIdx = idx
    }
    if (x > 0 && mask[idx - 1] && !visited[idx - 1]) { visited[idx - 1] = 1; queue[tail++] = idx - 1 }
    if (x + 1 < width && mask[idx + 1] && !visited[idx + 1]) { visited[idx + 1] = 1; queue[tail++] = idx + 1 }
    if (y > 0 && mask[idx - width] && !visited[idx - width]) { visited[idx - width] = 1; queue[tail++] = idx - width }
    if (y + 1 < height && mask[idx + width] && !visited[idx + width]) { visited[idx + width] = 1; queue[tail++] = idx + width }
  }
  return { area: tail, startX: minX, startY: minY, minIdx }
}

function traceMooreBoundary(mask, width, height, startX, startY) {
  const isFg = (x, y) => x >= 0 && x < width && y >= 0 && y < height && mask[y * width + x] > 0
  // Single isolated pixel cannot form a valid polygon; caller filters by minPixels anyway.
  let cx = startX
  let cy = startY
  let bx = startX - 1
  let by = startY
  const ring = [[cx + 0.5, cy + 0.5]]
  const firstBack = `${bx},${by}`
  const limit = Math.min(200_000, width * height * 2 + 16)

  const dirFrom = (px, py, qx, qy) => {
    const dx = qx - px
    const dy = qy - py
    for (let i = 0; i < 8; i += 1) {
      if (DX[i] === dx && DY[i] === dy) return i
    }
    return 0
  }

  for (let step = 0; step < limit; step += 1) {
    const startDir = (dirFrom(cx, cy, bx, by) + 1) % 8
    let found = false
    let prevX = bx
    let prevY = by
    for (let offset = 0; offset < 8; offset += 1) {
      const dir = (startDir + offset) % 8
      const nx = cx + DX[dir]
      const ny = cy + DY[dir]
      if (isFg(nx, ny)) {
        bx = prevX
        by = prevY
        cx = nx
        cy = ny
        found = true
        break
      }
      prevX = nx
      prevY = ny
    }
    if (!found) break
    if (cx === startX && cy === startY && `${bx},${by}` === firstBack && ring.length >= 3) break
    const last = ring[ring.length - 1]
    if (last[0] !== cx + 0.5 || last[1] !== cy + 0.5) {
      ring.push([cx + 0.5, cy + 0.5])
    }
  }
  return ring
}

function dropCollinear(points) {
  if (points.length <= 3) return points
  const out = []
  for (let i = 0; i < points.length; i += 1) {
    const a = points[(i - 1 + points.length) % points.length]
    const b = points[i]
    const c = points[(i + 1) % points.length]
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (Math.abs(cross) > 1e-6) out.push(b)
  }
  return out.length >= 3 ? out : points
}

function smoothBinaryMask(mask, width, height) {
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - 1)
    const y2 = Math.min(height - 1, y + 1)
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - 1)
      const x2 = Math.min(width - 1, x + 1)
      let sum = 0
      for (let yy = y0; yy <= y2; yy += 1) {
        const row = yy * width
        for (let xx = x0; xx <= x2; xx += 1) {
          if (mask[row + xx]) sum += 1
        }
      }
      if (sum >= 5) out[y * width + x] = 1
    }
  }
  return out
}

/**
 * Extract exterior polygon rings from a binary mask (`Uint8Array` / array-like).
 *
 * @param {ArrayLike<number>} mask Non-zero = foreground pixel
 * @param {number} width Mask width in pixels
 * @param {number} height Mask height in pixels
 * @param {object} [options]
 * @param {number} [options.minPixels=16] Minimum connected-component area
 * @param {number} [options.maxVertices=36] Maximum vertices after simplification
 * @param {boolean} [options.normalize=true] Return 0..1000 integer coordinates when true, else pixel space
 * @returns {{ area: number, polygon: number[][] }[]}
 */
export function extractMaskPolygons(mask, width, height, options = {}) {
  const w = Math.floor(Number(width))
  const h = Math.floor(Number(height))
  if (!(w >= 2) || !(h >= 2) || !mask || mask.length < w * h) return []
  const minPixels = Math.max(4, Math.round(Number(options.minPixels) || 16))
  const maxVertices = Math.max(4, Math.min(64, Math.round(Number(options.maxVertices) || 36)))
  const maxComponents = options.maxComponents > 0 ? Math.round(Number(options.maxComponents)) : Infinity
  const minEpsilon = Number(options.minEpsilon) > 0 ? Number(options.minEpsilon) : 0.001
  const normalize = options.normalize !== false
  const src = options.smooth === true ? smoothBinaryMask(mask, w, h) : mask

  const visited = new Uint8Array(w * h)
  const queue = new Int32Array(w * h)
  const components = []
  for (let idx = 0; idx < w * h; idx += 1) {
    if (!src[idx] || visited[idx]) continue
    const comp = floodComponent(src, visited, queue, w, h, idx)
    if (comp.area >= minPixels) components.push(comp)
  }
  components.sort((a, b) => b.area - a.area)
  const limited = Number.isFinite(maxComponents) ? components.slice(0, maxComponents) : components

  const results = []
  for (const comp of limited) {
    const rawRing = traceMooreBoundary(src, w, h, comp.startX, comp.startY)
    const cleaned = dropCollinear(rawRing)
    if (cleaned.length < 3) continue
    const unitRing = cleaned.map(([x, y]) => [x / w, y / h])
    const { ring: simplifiedUnit } = simplifyRingToLimit(unitRing, maxVertices, minEpsilon)
    const finalRing = simplifiedUnit.map(([ux, uy]) =>
      normalize
        ? [Math.max(0, Math.min(1000, Math.round(ux * 1000))), Math.max(0, Math.min(1000, Math.round(uy * 1000)))]
        : [Number((ux * w).toFixed(2)), Number((uy * h).toFixed(2))],
    )
    const deduped = dropCollinear(finalRing)
    if (deduped.length < 3) continue
    if (ringCrossesItself(deduped)) {
      const gentle = dropCollinear(
        unitRing.map(([ux, uy]) =>
          normalize
            ? [Math.max(0, Math.min(1000, Math.round(ux * 1000))), Math.max(0, Math.min(1000, Math.round(uy * 1000)))]
            : [Number((ux * w).toFixed(2)), Number((uy * h).toFixed(2))],
        ),
      )
      if (gentle.length >= 3 && gentle.length <= 64 && !ringCrossesItself(gentle)) {
        results.push({ area: comp.area, polygon: gentle })
      }
      continue
    }
    results.push({ area: comp.area, polygon: deduped })
  }
  return results
}
