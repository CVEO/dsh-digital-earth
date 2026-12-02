const badBoundary = () => new Error('analysis: [invalid_polygon] Use a simple WGS84 polygon with at most 128 distinct vertices across all rings.')

export function earthworkRings(polygon, holes = []) {
  if (!Array.isArray(holes) || holes.length > 41) throw badBoundary()
  const rings = []
  let count = 0
  for (const raw of [polygon, ...holes]) {
    if (!Array.isArray(raw) || raw.length < 3 || raw.length > 129 ||
      raw.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90)) throw badBoundary()
    const [first, last] = [raw[0], raw.at(-1)]
    const ring = first[0] === last[0] && first[1] === last[1] ? raw.slice(0,-1) : raw
    count += ring.length
    if (ring.length < 3 || count > 128 || new Set(ring.map(p => p.join(','))).size !== ring.length) throw badBoundary()
    rings.push(ring)
  }
  return rings
}
