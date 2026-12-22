import { DEFAULT_SOURCES, tiandituLabelSource } from '../../shared/map-sources.js'
import { imageryProvider, loadCesium, terrainProvider } from '../api.js'

export async function switchNearbyImagery(catalog, center, switchImagery, withTimeout) {
  const source = catalog?.imagery?.find(layer => layer.id === 'tianditu-imagery-plain')
  if (!source) return 'missing'
  try {
    const Cesium = await loadCesium()
    const point = Cesium.Cartographic.fromDegrees(center[0], center[1])
    const provider = await withTimeout(imageryProvider(Cesium, source))
    const level = Math.min(15, provider.maximumLevel ?? 15)
    const tile = provider.tilingScheme.positionToTileXY(point, level)
    const image = tile && await withTimeout(provider.requestImage(tile.x, tile.y, level))
    if (!(image?.width > 0 && image?.height > 0)) return 'unavailable'
    image.close?.()
    return (await switchImagery(source.id))?.ok ? 'ok' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/** Exercise the same proxy, tiling scheme and browser decoders used in the viewer. */
export async function probeTiandituConnection(entry, kind) {
  const Cesium = await loadCesium()
  const terrain = kind === 'terrain'
  const id = terrain ? 'tianditu-terrain' : 'tianditu-imagery-labels'
  const preset = DEFAULT_SOURCES[terrain ? 'terrain' : 'imagery'].find(row => row.id === id)
  const source = { ...preset, connectionId: entry.id }
  const labels = tiandituLabelSource(source)
  const level = 7
  const point = Cesium.Cartographic.fromDegrees(114.3, 30.6)
  for (const row of labels ? [source, labels] : [source]) {
    const provider = await (terrain ? terrainProvider : imageryProvider)(Cesium, row)
    const tile = provider.tilingScheme.positionToTileXY(point, level)
    if (terrain) {
      if (!await provider.requestTileGeometry(tile.x, tile.y, level)) throw new Error('provider')
    } else {
      const image = await provider.requestImage(tile.x, tile.y, level)
      if (!(image?.width > 0 && image?.height > 0)) throw new Error('provider')
      image.close?.()
    }
  }
}
