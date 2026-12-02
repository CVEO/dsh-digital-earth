/** A distance parameterization shared by profile sampling, rendering, and hover. */
export function profileRoute(Cesium, positions, ellipsoid) {
  const edges = []
  let length = 0
  const vertices = positions.map(([lon, lat]) => Cesium.Cartographic.fromDegrees(lon, lat))
  for (let i = 1; i < vertices.length; i++) {
    const start = vertices[i - 1], end = vertices[i]
    if (start.longitude === end.longitude && start.latitude === end.latitude) continue
    const line = new Cesium.EllipsoidGeodesic(start, end, ellipsoid)
    const distance = line.surfaceDistance
    if (!Number.isFinite(distance) || distance <= 0) continue
    edges.push({ line, start: length, end: length + distance })
    length += distance
  }
  if (!edges.length) throw new Error('analysis: [zero_length] next: choose two distinct locations.')
  return {
    surfaceDistance: length,
    breaks: edges.slice(1).map(edge => edge.start / length),
    interpolateUsingFraction(fraction, result) {
      const along = Math.min(1, Math.max(0, fraction)) * length
      const edge = edges.find(edge => along <= edge.end) ?? edges[edges.length - 1]
      return edge.line.interpolateUsingFraction((along - edge.start) / (edge.end - edge.start), result)
    },
  }
}
