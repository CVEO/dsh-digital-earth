import { commandId, overlayRowsWithEntities } from './agent-overlays.js'
import { queryVector, vectorFeatureIds, vectorFeatures } from '../../shared/vector-query.js'

export function selectedFeatureRef(descriptor) {
  const command = descriptor?.command
  const features = command && vectorFeatures(command.geojson)
  const index = features?.indexOf(descriptor.feature) ?? -1
  if (index < 0) return null
  return { source: 'layer:' + commandId(command), id: vectorFeatureIds(features)[index] }
}

export function selectSceneLayer(state, args) {
  const layers = overlayRowsWithEntities(state).filter((row) => row.geojson)
  if (args.source === 'scene') {
    const offset = args.offset ?? 0
    return {
      source: 'scene',
      truncated: layers.length - offset > args.limit,
      results: layers.slice(offset, offset + args.limit).map((row) => ({
        source: 'layer:' + row.selectionId, name: row.label.slice(0, 96), origin: row.origin,
      })),
    }
  }
  const id = args.source.slice('layer:'.length)
  const layer = layers.find((row) => row.selectionId === id)
  if (!layer) throw new Error('[layer_missing] Vector layer is unavailable. next: Call earth_select with source="scene" to list the current vector layers.')
  return { source: args.source, crs: 'OGC:CRS84', ...queryVector(vectorFeatures(layer.geojson) ?? [], args) }
}
