import { earthworkRings } from '../../shared/earthwork-boundary.js'
import { DEFAULT_SAMPLE_BUDGET } from './height-service.js'

const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

function intersects(a, b, c, d) {
  const overlaps = (x, y, u, v) => Math.max(Math.min(x,y), Math.min(u,v)) <= Math.min(Math.max(x,y), Math.max(u,v))
  return overlaps(a.x,b.x,c.x,d.x) && overlaps(a.y,b.y,c.y,d.y) &&
    orient(a,b,c) * orient(a,b,d) <= 0 && orient(c,d,a) * orient(c,d,b) <= 0
}

// Subdivide every triangle together so adjacent faces share midpoint samples.
function refineMesh(points, indices) {
  let faces = []
  for (let i = 0; i < indices.length; i += 3) faces.push(indices.slice(i, i + 3))
  for (;;) {
    const added = []
    const edges = new Map()
    function midpoint(a, b) {
      const key = `${Math.min(a,b)}:${Math.max(a,b)}`
      if (!edges.has(key)) {
        edges.set(key, points.length + added.length)
        added.push({ x: (points[a].x + points[b].x) / 2, y: (points[a].y + points[b].y) / 2 })
      }
      return edges.get(key)
    }
    const refined = []
    for (const [a,b,c] of faces) {
      const ab = midpoint(a,b), bc = midpoint(b,c), ca = midpoint(c,a)
      refined.push([a,ab,ca], [b,bc,ab], [c,ca,bc], [ab,bc,ca])
    }
    if (points.length + added.length > DEFAULT_SAMPLE_BUDGET) return faces
    points.push(...added)
    faces = refined
  }
}

function inside(point, ring) {
  let contained = false
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i+1) % ring.length]
    if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + (point.y-a.y)*(b.x-a.x)/(b.y-a.y)) contained = !contained
  }
  return contained
}

function validateRings(rings) {
  const invalid = () => { throw new Error('analysis: [invalid_polygon] Holes must lie strictly inside the boundary without crossing, nesting or touching.') }
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r]
    const signedArea = ring.reduce((a,p,i) => a + orient(ring[0], p, ring[(i+1)%ring.length]), 0)
    if (Math.abs(signedArea) <= 0.000001) invalid()
    if (r > 0 && !inside(ring[0], rings[0])) invalid()
    for (let s = 0; s <= r; s++) {
      const other = rings[s]
      if (s > 0 && s !== r && (inside(ring[0],other) || inside(other[0],ring))) invalid()
      for (let i = 0; i < ring.length; i++) {
        for (let j = s === r ? i+2 : 0; j < other.length; j++) {
          if (s === r && i === 0 && j === other.length-1) continue
          if (intersects(ring[i],ring[(i+1)%ring.length],other[j],other[(j+1)%other.length])) invalid()
        }
      }
    }
  }
}

export function terrainMesh(C, polygon, holes) {
  const boundary = earthworkRings(polygon, holes)
  const positions = boundary.flat().map(([lon,lat]) => C.Cartesian3.fromDegrees(lon,lat))
  if (C.BoundingSphere.fromPoints(positions).radius > 10000) throw new Error('analysis: [site_too_large] Select a local site within a 10 km radius.')
  const plane = C.EllipsoidTangentPlane.fromPoints(positions, C.Ellipsoid.WGS84)
  const points = plane.projectPointsOntoPlane(positions)
  let index = 0
  const starts = []
  const rings = boundary.map(ring => {
    starts.push(index)
    const projected = points.slice(index, index + ring.length)
    index += ring.length
    return projected
  })
  validateRings(rings)
  const indices = C.PolygonPipeline.triangulate(points, starts.slice(1))
  const area = indices.reduce((sum, index, i) => i % 3 ? sum : sum + Math.abs(orient(points[index], points[indices[i+1]], points[indices[i+2]])) / 2, 0)
  if (!(area > 0.01)) throw new Error('analysis: [invalid_polygon] The footprint has insufficient area.')
  const faces = refineMesh(points, indices)
  const cartos = points.map(p => C.Cartographic.fromCartesian(plane.projectPointOntoEllipsoid(p)))
  return { points, faces, cartos }
}

// Integrate the positive and negative parts of a linear height field. A plane
// cutting a face isolates one similar triangle around its lone positive/negative vertex.
export function integrateTerrain({ points, faces }, heights, design) {
  let footprint = 0, covered = 0, surface = 0, cut = 0, fill = 0, longest = 0
  for (const ids of faces) {
    const [a,b,c] = ids.map(i => points[i])
    const area = Math.abs(orient(a,b,c)) / 2
    footprint += area
    const levels = ids.map(i => heights[i])
    if (!levels.every(Number.isFinite)) continue
    covered += area
    const [u,v,w] = levels
    const dx = (b.y-a.y)*(w-u) - (v-u)*(c.y-a.y)
    const dy = (v-u)*(c.x-a.x) - (b.x-a.x)*(w-u)
    surface += Math.hypot(dx, dy, 2*area) / 2
    longest = Math.max(longest, Math.hypot(a.x-b.x,a.y-b.y), Math.hypot(b.x-c.x,b.y-c.y), Math.hypot(c.x-a.x,c.y-a.y))
    if (design === undefined) continue
    const [lo,mid,hi] = levels.map(h => h - design).sort((x,y) => x-y)
    const net = area * (lo+mid+hi)/3
    if (lo >= 0) cut += net
    else if (hi <= 0) fill -= net
    else if (mid <= 0) {
      const positive = area * hi / 3 * (hi / (hi-lo)) * (hi / (hi-mid))
      cut += positive
      fill += positive-net
    } else {
      const negative = area * -lo / 3 * (lo / (lo-hi)) * (lo / (lo-mid))
      fill += negative
      cut += net+negative
    }
  }
  if (!covered) throw new Error('analysis: [no_height_data] No complete terrain triangles within this footprint.')
  return { footprint_m2: footprint, covered_m2: covered, missing_m2: Math.max(0, footprint-covered),
    coverage_ratio: covered/footprint, terrain_surface_m2: surface, max_edge_m: longest,
    ...(design === undefined ? {} : { design_height: design, cut_m3: cut, fill_m3: fill, net_cut_m3: cut-fill }) }
}

export async function analyzeEarthwork(C, sampler, args, onMesh) {
  if (!sampler.hasRealTerrain()) throw new Error('analysis: [no_height_data] Enable a terrain provider before sampling.')
  if (args.design_height !== undefined && !Number.isFinite(args.design_height)) throw new Error('analysis: [invalid_height] Enter a finite design elevation.')
  const mesh = terrainMesh(C, args.polygon, args.holes)
  const sampled = await sampler.sampleMany(mesh.cartos, { mode: 'terrain', siteEstimate: true })
  const heights = sampled.values.map(value => value?.height)
  const metrics = integrateTerrain(mesh, heights, args.design_height)
  onMesh?.(mesh, heights)
  return { operation: 'earthwork', holes: args.holes?.length ?? 0, source: 'terrain', vertical_datum: 'WGS84 ellipsoidal height', method: 'local tangent plane, linearly interpolated terrain triangles',
    height_source: sampled.height_source, warnings: sampled.warnings, samples_total: heights.length,
    samples_with_data: heights.filter(Number.isFinite).length, ...metrics }
}
