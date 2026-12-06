import { ION_TILESETS, ION_WORLD_TERRAIN } from '../../shared/ion-presets.js'
import { REMOTE_PROXY_TIMEOUT_MS } from '../constants.js'
import { createIonAssetPager } from '../provider-resources.js'
import { fetchConnection, listMapConnections, resolveConnection } from '../provider-store.js'

const error = (code, hint) => new Error('[' + code + '] next: ' + hint)

export async function ionCatalog(listConnections = listMapConnections) {
  const connections = (await listConnections()).filter(row => row.type === 'ion' && row.enabled).map(
    ({ id, name, configured }) => ({ id, name: name || id, configured }),
  )
  return { assets: ION_TILESETS.map(({ id, name, alias }) => ({ id, name, alias, type: '3DTILES' })).concat(ION_WORLD_TERRAIN), connections }
}

const readAssetPage = createIonAssetPager(fetchConnection)

export async function accountCatalog({ connection, cursor, offset = 0 }, signal, lookup = resolveConnection, read = readAssetPage) {
  const timeout = AbortSignal.timeout(REMOTE_PROXY_TIMEOUT_MS)
  const provider = await lookup(connection)
  try {
    const { items, nextPage } = await read(provider, cursor, signal ? AbortSignal.any([signal, timeout]) : timeout)
    const limit = 8
    const moreHere = offset + limit < items.length
    const next = moreHere ? { connection, cursor, offset: offset + limit } : nextPage ? { connection, cursor: nextPage } : null
    return { connection, assets: items.slice(offset, offset + limit), next }
  } catch (cause) {
    signal?.throwIfAborted()
    const known = ['provider', 'ion_token_missing', 'ion_token_invalid', 'ion_asset_forbidden', 'page']
    const code = known.includes(cause.message) ? cause.message : 'ion_unavailable'
    throw error(code, code === 'ion_asset_forbidden'
      ? 'Account listing is restricted. Use add_asset with a known 3D Tiles asset ID if the connection permits reading it.'
      : 'Check the ion connection or restart catalog pagination.')
  }
}

export async function resolveIonAsset(args, listConnections) {
  const { connections } = await ionCatalog(listConnections)
  const asset = [...ION_TILESETS, ION_WORLD_TERRAIN].find(row => row.alias === args.asset || row.legacyAliases?.includes(args.asset) || String(row.id) === args.asset)
  const id = asset?.id ?? Number(args.asset)
  if (!id || !Number.isSafeInteger(id) || id < 1) throw error('unknown_asset', 'Use catalog for a preset alias or specify a numeric 3D Tiles asset ID.')
  let connection
  if (args.connection) connection = connections.find(row => row.id === args.connection)
  else {
    const ready = connections.filter(row => row.configured)
    if (ready.length > 1) throw error('choose_connection', 'Choose an ion connection ID from catalog.')
    connection = ready[0]
  }
  if (!connection?.configured) throw error('ion_unavailable', 'Enable an ion connection with asset read access in settings.')
  return { assetId: id, name: asset?.name || 'ion #' + id, connectionId: connection.id }
}

export async function searchScenePlaces(service, args, signal) {
  let provider = args.provider
  if ((args.scope || args.poiId) && !provider) {
    const capable = (await service.listProviders()).filter(row => args.poiId ? row.resolvePoi : row.scopes?.includes(args.scope.mode))
    const available = capable.filter(row => row.ready)
    if (capable.length && !available.length) throw error('place_key', 'Configure a Web Service API key for ' + capable.map(row => row.name).join(', ') + ' in Settings > Services.')
    if (available.length !== 1) throw error('place_provider', 'Use providers to choose an enabled connection that supports this place operation.')
    provider = available[0].source.slice(6)
  }
  try {
    const found = await service.search({ ...args, ...(provider && { provider }), language: /\p{Script=Han}/u.test(args.query) ? 'zh' : 'en' }, signal)
    const { results, ...page } = found
    return { ...page, crs: 'OGC:CRS84', results }
  } catch (cause) {
    signal?.throwIfAborted()
    if (cause.code === 'key') {
      const kind = cause.need === 'web_service_key' ? 'Web Service API key' : 'service credential'
      throw error('place_key', 'Configure the ' + kind + ' for ' + (cause.provider || provider || 'the selected provider') + ' in Settings > Services.')
    }
    const reason = ['input', 'page', 'disabled', 'rate', 'denied', 'rejected'].includes(cause.code) ? cause.code : 'unavailable'
    throw error('place_' + reason, 'Check providers, query and scope. Use configured Amap for spatial search.')
  }
}
