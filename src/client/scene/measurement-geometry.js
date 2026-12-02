import geographiclib from 'geographiclib-geodesic'
import { geodesicLength, planarArea } from '../format.js'

export function measureLength(Cesium, points, basis) {
  if (basis !== 'spatial' && basis !== 'face') return geodesicLength(Cesium, points)
  return points.slice(1).reduce((sum, p, i) => sum + Cesium.Cartesian3.distance(points[i], p), 0)
}

// Project onto the dominant plane of the polygon normal so vertical surfaces
// triangulate as well as roofs. The returned indices address the original ECEF vertices.
export function faceTriangles(Cesium, points) {
  const origin = points[0]
  const local = points.map(p => Cesium.Cartesian3.subtract(p, origin, new Cesium.Cartesian3()))
  const normal = new Cesium.Cartesian3()
  local.forEach((p, i) => {
    const cross = Cesium.Cartesian3.cross(p, local[(i + 1) % local.length], new Cesium.Cartesian3())
    Cesium.Cartesian3.add(normal, cross, normal)
  })
  const axes = ['x', 'y', 'z'].sort((a, b) => Math.abs(normal[a]) - Math.abs(normal[b]))
  const projected = local.map(p => new Cesium.Cartesian2(p[axes[0]], p[axes[1]]))
  return Cesium.PolygonPipeline.triangulate(projected)
}

export function measureArea(Cesium, points, basis) {
  if (points.length < 3) return 0
  if (basis === 'ellipsoid') {
    const polygon = geographiclib.Geodesic.WGS84.Polygon(false)
    for (const p of points) {
      const c = Cesium.Cartographic.fromCartesian(p)
      polygon.AddPoint(Cesium.Math.toDegrees(c.latitude), Cesium.Math.toDegrees(c.longitude))
    }
    return Math.abs(polygon.Compute(false, true).area)
  }
  if (basis !== 'face') return planarArea(Cesium, points)
  const indices = faceTriangles(Cesium, points)
  let area = 0
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.slice(i, i + 3).map(index => points[index])
    const ab = Cesium.Cartesian3.subtract(b, a, new Cesium.Cartesian3())
    const ac = Cesium.Cartesian3.subtract(c, a, new Cesium.Cartesian3())
    area += Cesium.Cartesian3.magnitude(Cesium.Cartesian3.cross(ab, ac, ab)) / 2
  }
  return area
}

/** Bind displayed triangle edges to the same decomposition used for the numerical area. */
export function drawMeasuredFace(Cesium, points, add, color) {
  const indices = faceTriangles(Cesium, points)
  for (let i = 0; i < indices.length; i += 3) {
    const triangle = indices.slice(i, i + 3).map(index => points[index])
    add({ polygon: { hierarchy: new Cesium.PolygonHierarchy(triangle), material: color.withAlpha(0.28), perPositionHeight: true } })
    add({ polyline: { positions: [...triangle, triangle[0]], width: 1, material: color.withAlpha(0.55), arcType: Cesium.ArcType.NONE } })
  }
}
