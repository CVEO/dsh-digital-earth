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
