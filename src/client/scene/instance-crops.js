// Convert normalized detector boxes to context crops in the frozen frame.
// The proposal is only a camera window. It never becomes a feature.
// With a broad catalog a detector can return one extent for an entire row of
// roofs or put a road and its surroundings in a single box. Give footprints and
// road surfaces their own localization pass. Small catalogs use one request.
export function classWindows(windows, classes, separateClasses = false) {
  if (separateClasses && classes.length > 1) return windows.flatMap(w => classes.map(c => ({
    ...w, id: w.id + '/class' + c.id, classIds: [c.id],
  })))
  const groups = [
    classes.filter(c => c.key === 'building'),
    classes.filter(c => c.key === 'road'),
    classes.filter(c => c.key !== 'building' && c.key !== 'road'),
  ].filter(group => group.length)
  if (groups.length === 1) return windows
  return windows.flatMap(window => groups.map((group, i) => ({
    ...window, id: window.id + '/c' + (i+1), classIds: group.map(c => c.id),
  })))
}

export function traceWindows(boxes, window, width, height, classes) {
  const tasks = []
  for (const [i, item] of boxes.entries()) {
    const cls = classes.get(String(item.classId)), b = item.box
    if (!cls || !Array.isArray(b) || b.length !== 4 || !b.every(n => Number.isFinite(n) && n >= 0 && n <= 1000)) continue
    const {rect,core} = window
    const x = rect.left + rect.width * (b[0]+b[2]) / 2000
    const y = rect.top + rect.height * (b[1]+b[3]) / 2000
    const w = rect.width * (b[2]-b[0]) / 1000
    const h = rect.height * (b[3]-b[1]) / 1000
    if (w < 2 || h < 2 || x < core.left || x >= core.left+core.width || y < core.top || y >= core.top+core.height) continue
    const dx = Math.min(511, Math.max(5, w*0.78)), dy = Math.min(511, Math.max(5, h*0.78))
    const left = Math.max(0, Math.floor(x-dx)), top = Math.max(0, Math.floor(y-dy))
    const right = Math.min(width, Math.ceil(x+dx)), bottom = Math.min(height, Math.ceil(y+dy))
    const targetRect = {left, top, width:right-left, height:bottom-top}
    tasks.push({id:`${window.id}/o${i+1}`, depth:window.depth, rect:targetRect, core,
      mode:'trace', classId:item.classId, proposal:{left:x-w/2,top:y-h/2,width:w,height:h}})
  }
  // Detectors often list a whole class before the next one. A short budget
  // should still sample each detected class.
  const byClass = new Map()
  for (const task of tasks) {
    if (!byClass.has(task.classId)) byClass.set(task.classId, [])
    byClass.get(task.classId).push(task)
  }
  const ordered = []
  for (let i = 0; ordered.length < tasks.length; i++) {
    for (const group of byClass.values()) if (group[i]) ordered.push(group[i])
  }
  return ordered
}

export const TRACE_ANGLE = Math.PI / 7

// Map a rotated square probe back to 0..1000 in the original crop. Corners
// outside the photographed region are padding and cannot define an outline.
export function unrotateOutline(points) {
  const cos = Math.cos(TRACE_ANGLE), sin = Math.sin(TRACE_ANGLE)
  const ring = []
  for (const [x, y] of points) {
    const px = 500 + (x-500)*cos + (y-500)*sin
    const py = 500 - (x-500)*sin + (y-500)*cos
    if (px < -8 || px > 1008 || py < -8 || py > 1008) return null
    ring.push([px,py].map(n => Math.round(Math.max(0, Math.min(1000,n)))))
  }
  return ring
}

export function agreesWithProposal(candidate, window) {
  const a = candidate.bbox, b = window.proposal
  // A tight proposal was deliberately padded. A ring filling that padded
  // canvas is an image-frame echo, even if the detector predicted a real object.
  if (candidate.areaPx >= window.rect.width * window.rect.height * 0.94) return false
  const overlap = Math.max(0, Math.min(a.right,b.left+b.width)-Math.max(a.left,b.left)) *
    Math.max(0, Math.min(a.bottom,b.top+b.height)-Math.max(a.top,b.top))
  const union = a.width*a.height + b.width*b.height - overlap
  return union > 0 && overlap/union >= 0.38
}

export function normalizeRegion(region, frameWidth, frameHeight) {
  const clamp = (value, low, high) => (value < low ? low : value > high ? high : value)
  if (!region || typeof region !== 'object') {
    return { left: 0, top: 0, width: frameWidth, height: frameHeight }
  }
  const left = clamp(Math.floor(Number(region.left) || 0), 0, frameWidth - 1)
  const top = clamp(Math.floor(Number(region.top) || 0), 0, frameHeight - 1)
  const right = clamp(Math.ceil((Number(region.left) || 0) + (Number(region.width) || 0)), left + 1, frameWidth)
  const bottom = clamp(Math.ceil((Number(region.top) || 0) + (Number(region.height) || 0)), top + 1, frameHeight)
  const width = right - left
  const height = bottom - top
  if (width < 32 || height < 32) {
    return { left: 0, top: 0, width: frameWidth, height: frameHeight }
  }
  return { left, top, width, height }
}

/**
 * Derive the cropped device-pixel sub-rectangle covering `filterBBox` inside a
 * nadir capture so AOI runs only scan pixels around the user's drawn box.
 */
export function resolveAoiRegion(filterBBox, capture, halo) {
  const frameBBox = capture?.bbox
  if (!filterBBox || !frameBBox) return null
  const { width, height } = capture
  const spanLon = frameBBox.east - frameBBox.west
  const spanLat = frameBBox.north - frameBBox.south
  if (!(spanLon > 0) || !(spanLat > 0) || !(width >= 32) || !(height >= 32)) return null
  const x1 = ((filterBBox.west - frameBBox.west) / spanLon) * width
  const x2 = ((filterBBox.east - frameBBox.west) / spanLon) * width
  const y1 = ((frameBBox.north - filterBBox.north) / spanLat) * height
  const y2 = ((frameBBox.north - filterBBox.south) / spanLat) * height
  if (![x1, x2, y1, y2].every(Number.isFinite)) return null
  const pad = Math.max(16, Math.round(halo * 0.5))
  const left = Math.max(0, Math.floor(Math.min(x1, x2)) - pad)
  const top = Math.max(0, Math.floor(Math.min(y1, y2)) - pad)
  const right = Math.min(width, Math.ceil(Math.max(x1, x2)) + pad)
  const bottom = Math.min(height, Math.ceil(Math.max(y1, y2)) + pad)
  const regionWidth = right - left
  const regionHeight = bottom - top
  if (regionWidth < 32 || regionHeight < 32) return null
  if (regionWidth * regionHeight >= width * height * 0.85) return null
  return { left, top, width: regionWidth, height: regionHeight }
}

/**
 * Compare an axis-aligned ring against the detector proposal that produced the
 * crop. `coverage` is the share of the proposal the ring covers; `ratio` is the
 * ring/proposal area ratio. A tight rectangular roof scores ~0.9 coverage at
 * ratio ~1.0, while a lazy box that fills the padded crop scores ~1.0 coverage
 * at ratio ~2.4 (the crop is padded to 1.56x the proposal per axis).
 */
export function boxAgreement(polygon, window) {
  const proposal = window?.proposal
  const rect = window?.rect
  if (!proposal || !rect || !(proposal.width > 0) || !(proposal.height > 0)) return null
  if (!Array.isArray(polygon) || polygon.length < 3) return null
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const vertex of polygon) {
    const x = rect.left + (Number(vertex?.[0]) / 1000) * rect.width
    const y = rect.top + (Number(vertex?.[1]) / 1000) * rect.height
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    if (x < left) left = x
    if (x > right) right = x
    if (y < top) top = y
    if (y > bottom) bottom = y
  }
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null
  const overlapWidth = Math.max(0, Math.min(right, proposal.left + proposal.width) - Math.max(left, proposal.left))
  const overlapHeight = Math.max(0, Math.min(bottom, proposal.top + proposal.height) - Math.max(top, proposal.top))
  const proposalArea = proposal.width * proposal.height
  return {
    coverage: (overlapWidth * overlapHeight) / proposalArea,
    ratio: ((right - left) * (bottom - top)) / proposalArea,
  }
}

// A rectangular ring is kept as-is when it plausibly is the traced object.
// Coverage 0.65 keeps the later IoU gate (0.38 against a ring that may be up to
// 1.35x the proposal) satisfied, so an accepted box is never discarded as invalid.
const BOX_MAX_AREA_RATIO = 1.35
const BOX_MIN_COVERAGE = 0.65

/**
 * True when an axis-aligned ring matches the proposal closely enough to be the
 * object's real footprint. Rejecting every rectangle is wrong: most roofs are
 * axis-aligned in a nadir frame, so the check must only flag lazy crop-filling
 * boxes.
 */
export function matchesProposalBox(polygon, window) {
  const agreement = boxAgreement(polygon, window)
  return !!agreement && agreement.ratio <= BOX_MAX_AREA_RATIO && agreement.coverage >= BOX_MIN_COVERAGE
}
