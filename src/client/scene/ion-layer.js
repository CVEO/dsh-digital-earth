import { ionAssetLink } from '../api.js'

/** Share one in-flight request between catalog and scene tools for this viewer. */
export async function openIonLayer(asset, layers, pending, loadTileset, show) {
  const url = ionAssetLink(asset)
  const existing = layers.find(layer => layer.url === url)
  if (existing) {
    if (existing.visible === false) show(existing.id, true)
    return existing
  }
  if (pending.has(url)) return pending.get(url)
  const promise = loadTileset(url, asset.name || 'ion #' + asset.assetId, { kind: 'remote', url })
  pending.set(url, promise)
  try { return await promise } finally { pending.delete(url) }
}

/** A terrain asset selects a viewer surface instead of creating a scene primitive. */
export async function openIonTerrain(asset, sourcesRef, commit, updateSettings, applyTerrain) {
  const catalog = sourcesRef.current
  let source = catalog.terrain.find(row => row.type === 'ion' && row.assetId === asset.assetId && row.connectionId === asset.connectionId)
  if (!source) {
    const id = 'ion-terrain-' + crypto.randomUUID().slice(0, 8)
    source = { id, type: 'ion', assetId: asset.assetId, connectionId: asset.connectionId, name: asset.name || 'Cesium World Terrain' }
    const saved = await commit({ ...catalog, terrain: [...catalog.terrain, source] })
    if (!saved || !sourcesRef.current.terrain.some(row => row.id === id)) throw new Error('Could not save the ion terrain source.')
  }
  updateSettings({ terrain: source.id })
  const result = await applyTerrain(source.id, true)
  if (!result?.ok) throw new Error(result?.error || 'Terrain selection changed.')
  return { id: source.id, name: source.name, visible: true }
}
