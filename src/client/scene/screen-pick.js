import { terrainSource } from './terrain-source.js'
import { surfaceReadAt } from './content-use.js'
import { overlayOriginOf } from './agent-overlays.js'
import { normalizedToCssPosition, sampleCssPosition } from './screen-coords.js'

function agentOverlayEntities(state) {
  const entities = new Set()
  for (const commands of [state?.drawCommands, state?.measureCommands]) {
    for (const command of commands ?? []) {
      if (overlayOriginOf(command) !== 'agent') continue
      for (const entity of state.entityGroups?.get(command) ?? []) entities.add(entity)
    }
  }
  return entities
}

/** Sample the object and depth from the same render configuration. */
export function pickViewportPoints({ viewer, Cesium, size, points, overlays, pickResult }) {
  const agentEntities = agentOverlayEntities(overlays)
  const deferred = []

  function resultAt(position, hit, u, v, agent = null) {
    const read = surfaceReadAt(viewer, position, hit ?? null)
    const object = pickResult(position, hit ?? null)
    const sample = sampleCssPosition(viewer, Cesium, position, read)
    const terrain = viewer.scene.globe?.terrainProvider
    const ground = sample.hit_source === 'terrain' || (sample.hit_source === 'surface' && !hit)
    const source = ground && terrainSource(terrain)
    const native = ground && sample.point && terrain?.sampleLoadedTerrain?.(Cesium.Cartographic.fromDegrees(sample.point.lon, sample.point.lat))
    return {
      u,
      v,
      ...object,
      ...(agent ? { overlay_hit: true, overlay_name: String(agent.name ?? agent.id) } : {}),
      lon: sample.point?.lon ?? null,
      lat: sample.point?.lat ?? null,
      height: native ? native.height : sample.point?.height ?? null,
      hit_source: sample.hit_source,
      height_reference: source && source.reference !== 'WGS84_ellipsoid' ? source.reference : 'ellipsoid',
      ...(source && { height_source: source.name }),
      ...(native && { height_status: native.status, height_level: native.level }),
    }
  }

  viewer.render?.()
  const results = points.map(({ u, v }, index) => {
    const position = normalizedToCssPosition(Cesium, size, u, v)
    const hit = viewer.scene.pick(position, 1, 1)
    if (!agentEntities.has(hit?.id)) return resultAt(position, hit, u, v)
    deferred.push({ position, u, v, index, agent: hit.id })
    return null
  })
  if (deferred.length === 0) return results

  // Hide only proven Agent entities. One render serves the entire batch of
  // obstructed points, and both the object query and the depth read use it.
  const visibleAgentEntities = [...agentEntities].filter((entity) => entity.show)
  try {
    for (const entity of visibleAgentEntities) entity.show = false
    viewer.render()
    for (const { position, u, v, index, agent } of deferred) {
      results[index] = resultAt(position, viewer.scene.pick(position, 1, 1), u, v, agent)
    }
  } finally {
    for (const entity of visibleAgentEntities) entity.show = true
    viewer.render()
  }
  return results
}
