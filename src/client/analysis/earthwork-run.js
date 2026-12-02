import { earthworkPreview } from './earthwork-preview.js'
import { analyzeEarthwork } from './earthwork.js'

export function resolveEarthworkSite(args, sites) {
  if (args.annotation === undefined) return args
  if (args.polygon || args.holes) throw new Error('analysis: [invalid_polygon] next: use either annotation or a polygon.')
  const site = sites?.().find(item => item.id === args.annotation)
  if (!site) throw new Error('analysis: [unknown_annotation] next: select a current earthwork_sites id from earth_scene status.')
  const [polygon, ...holes] = site.geometry.coordinates.map(ring => ring.map(([lon, lat]) => [lon, lat]))
  const { annotation, ...rest } = args
  return { ...rest, polygon, holes }
}

export async function runEarthwork(Cesium, viewer, args, sampler, { getTerrainSource, isCurrent, clear, begin, add, publish }) {
  const provider = viewer.scene.globe.terrainProvider
  const terrainSource = getTerrainSource?.()
  let preview
  const result = await analyzeEarthwork(Cesium, sampler, args, (mesh, heights) => {
    preview = earthworkPreview(Cesium, mesh, heights, args.design_height)
  })
  if (!isCurrent() || provider !== viewer.scene.globe.terrainProvider) throw new Error('analysis: [cancelled] next: retry on the current terrain.')
  if (terrainSource) result.terrain_name = terrainSource.name
  clear()
  begin('earthwork', null)
  if (preview) add(Cesium, viewer, { id: 'earthwork-zones', rectangle: preview })
  for (const [index, boundary] of [args.polygon, ...(args.holes ?? [])].entries()) {
    const closed = boundary[0][0] === boundary.at(-1)[0] && boundary[0][1] === boundary.at(-1)[1] ? boundary : [...boundary, boundary[0]]
    add(Cesium, viewer, { id: `earthwork-boundary-${index}`, polyline: {
      positions: Cesium.Cartesian3.fromDegreesArray(closed.flat()), clampToGround: true,
      width: 3, material: Cesium.Color.fromCssColorString('#ffbf47'),
    } })
  }
  publish({ operation: 'earthwork', layerName: result.terrain_name, result })
  return result
}
