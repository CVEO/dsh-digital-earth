/** Sample missing elevations atomically. Existing absolute Z remains untouched. */
export async function sampleAnnotationTerrain(Cesium, provider, geometry) {
  if (!provider || provider instanceof Cesium.EllipsoidTerrainProvider) return null
  const samples = []
  const unresolved = []
  function copy(value) {
    if (!Array.isArray(value)) return value
    if (typeof value[0] !== 'number') return value.map(copy)
    const vertex = value.slice()
    if (!Number.isFinite(vertex[2])) {
      samples.push(Cesium.Cartographic.fromDegrees(vertex[0], vertex[1]))
      unresolved.push(vertex)
    }
    return vertex
  }
  const coordinates = copy(geometry.coordinates)
  if (!samples.length) return null
  const heights = await Cesium.sampleTerrainMostDetailed(provider, samples)
  if (heights.length !== samples.length || heights.some(p => !Number.isFinite(p?.height))) return null
  heights.forEach((p, i) => { unresolved[i][2] = p.height })
  return { ...geometry, coordinates }
}
