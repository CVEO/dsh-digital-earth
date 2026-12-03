import { imageryProvider, ionAssetLink, loadCesium, loadMeta, terrainProvider, tilesetResource } from '../api.js'

const types = { imagery: 'IMAGERY', terrain: 'TERRAIN', tiles3d: '3DTILES' }
const check = signal => signal?.throwIfAborted()

function tileAtCenter(Cesium, provider) {
  const level = provider.minimumLevel || 0
  const rectangle = provider.rectangle || provider.tilingScheme.rectangle
  const center = Cesium.Rectangle.center(rectangle)
  const tile = provider.tilingScheme.positionToTileXY(center, level)
  if (!tile) throw new Error('ion.noTile')
  return { x: tile.x, y: tile.y, level }
}

async function readModelContent(resource, signal, depth = 0) {
  check(signal)
  if (depth > 4) throw new Error('ion.noTile')
  const manifest = await resource.fetchJson()
  const stack = [manifest?.root]
  while (stack.length) {
    const tile = stack.pop()
    if (!tile) continue
    const content = tile.content || tile.contents?.[0]
    const uri = content?.uri || content?.url
    if (uri && !/[{}]/.test(uri)) {
      const child = resource.getDerivedResource({ url: uri })
      if (/\.json(?:[?#]|$)/i.test(uri)) return readModelContent(child, signal, depth + 1)
      check(signal)
      const data = await child.fetchArrayBuffer({ headers: { Range: 'bytes=0-127' } })
      if (data?.byteLength >= 4 && ['glTF', 'b3dm', 'pnts', 'i3dm', 'cmpt'].includes(new TextDecoder().decode(data.slice(0, 4)))) return
      throw new Error('ion.noTile')
    }
    if (tile.children) stack.push(...tile.children.slice().reverse())
  }
  throw new Error('ion.noTile')
}

/** Endpoint authorization and actual tile reads are reported separately. */
export async function probeIonAsset(source, kind, signal, onAuthorized, deps = {}) {
  const meta = await (deps.loadMeta || loadMeta)()
  if (!meta?.providerResourceBase) throw new Error('ion.hostUnavailable')
  const endpointUrl = `${meta.providerResourceBase}/${encodeURIComponent(source.connectionId)}/v1/assets/${source.assetId}/endpoint?expected=${types[kind]}`
  const response = await (deps.fetch || fetch)(endpointUrl, { signal, credentials: 'same-origin' })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 404 && !data.error) throw new Error('ion.hostUnavailable')
    throw new Error(({ ion_token_missing: 'ion.noKey', ion_token_invalid: 'ion.invalidKey',
      ion_asset_forbidden: 'ion.scope', ion_external_proxy: 'ion.externalProxy', ion_asset_type: 'ion.wrongType' })[data.error] || 'ion.endpointFailed')
  }
  if (data.type !== types[kind]) throw new Error('ion.wrongType')
  check(signal)
  onAuthorized()
  const Cesium = await (deps.loadCesium || loadCesium)()
  check(signal)
  if (kind === 'tiles3d') {
    return readModelContent(await (deps.tilesetResource || tilesetResource)(Cesium, ionAssetLink(source)), signal)
  }
  const imagery = kind === 'imagery'
  const provider = imagery ? await (deps.imageryProvider || imageryProvider)(Cesium, source)
    : await (deps.terrainProvider || terrainProvider)(Cesium, source)
  check(signal)
  const { x, y, level } = tileAtCenter(Cesium, provider)
  if (imagery) {
    const image = await provider.requestImage(x, y, level)
    if (!(image?.width > 0 && image?.height > 0)) throw new Error('ion.noTile')
    image.close?.()
  } else {
    if (provider.getTileDataAvailable?.(x, y, level) === false || !await provider.requestTileGeometry(x, y, level)) throw new Error('ion.noTile')
  }
}
