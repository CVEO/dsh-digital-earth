function inBox(point, [west, south, east, north]) {
  return point?.[0] >= west && point[0] <= east && point[1] >= south && point[1] <= north
}

function lineIntersectsBox(line, box, close = false) {
  if (!Array.isArray(line)) return false
  if (line.some((point) => inBox(point, box))) return true
  const [west, south, east, north] = box
  let from = close ? line.at(-1) : line[0]
  for (const to of close ? line : line.slice(1)) {
    if (Array.isArray(from) && Array.isArray(to)) {
      const [x, y] = from
      const dx = to[0] - x
      const dy = to[1] - y
      if (dx !== 0 && [west, east].some((edge) => {
        const t = (edge - x) / dx
        return t >= 0 && t <= 1 && y + t * dy >= south && y + t * dy <= north
      })) return true
      if (dy !== 0 && [south, north].some((edge) => {
        const t = (edge - y) / dy
        return t >= 0 && t <= 1 && x + t * dx >= west && x + t * dx <= east
      })) return true
    }
    from = to
  }
  return false
}

function insideRing([x, y], ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false
  let inside = false
  let previous = ring.at(-1)
  for (const current of ring) {
    if (Array.isArray(current) && Array.isArray(previous)) {
      const [ax, ay] = previous
      const [bx, by] = current
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside
    }
    previous = current
  }
  return inside
}

function polygonIntersectsBox(rings, box) {
  if (!Array.isArray(rings) || !rings.length) return false
  if (rings.some((ring) => lineIntersectsBox(ring, box, true))) return true
  const corner = box.slice(0, 2)
  return insideRing(corner, rings[0]) && !rings.slice(1).some((ring) => insideRing(corner, ring))
}

export function geometryIntersectsBox(geometry, box) {
  const pending = [geometry]
  while (pending.length) {
    const feature = pending.pop()
    const coordinates = feature?.coordinates
    switch (feature?.type) {
      case 'Point':
        if (inBox(coordinates, box)) return true
        break
      case 'MultiPoint':
        if (Array.isArray(coordinates) && coordinates.some((p) => inBox(p, box))) return true
        break
      case 'LineString':
        if (lineIntersectsBox(coordinates, box)) return true
        break
      case 'MultiLineString':
        if (Array.isArray(coordinates) && coordinates.some((line) => lineIntersectsBox(line, box))) return true
        break
      case 'Polygon':
        if (polygonIntersectsBox(coordinates, box)) return true
        break
      case 'MultiPolygon':
        if (Array.isArray(coordinates) && coordinates.some((polygon) => polygonIntersectsBox(polygon, box))) return true
        break
      case 'GeometryCollection':
        for (const child of Array.isArray(feature.geometries) ? feature.geometries : []) pending.push(child)
    }
  }
  return false
}
