import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { register } from 'node:module'
import { createProviderResourceHandler } from '../src/host/provider-resources.js'
import { streamRemoteBody } from '../src/host/routes.js'
import { migrateMapCatalog, normalizeConfig } from '../src/host/sources.js'
import { legacyMapConnectionId } from '../src/shared/provider-presets.js'

register(new URL('./helpers/react-stub-loader.mjs', import.meta.url))

async function fixture(t, { provider, upstream }) {
  const requests = []
  const handler = createProviderResourceHandler({
    base: '/resources', lookup: async id => id === provider.id ? provider : null, streamRemoteBody,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), ...init })
      return upstream(new URL(url), init)
    },
  })
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  return { get: path => fetch(origin + path, { headers: { connection: 'close' } }), requests }
}
const connection = { id: 'A_1', type: 'ion', proxy: 'direct', url: 'https://api.cesium.com/', key: 'master' }
const endpoint = { type: 'TERRAIN', url: 'https://tiles.example.org/assets/7/', accessToken: 'scoped', attributions: [] }
const prefix = '/resources/A_1'

test('Tianditu requires a configured key before exposing any tile policy, including terrain', async t => {
  const provider = { id: 'A_1', type: 'tianditu', proxy: 'direct', key: '' }
  const fx = await fixture(t, { provider, upstream: () => new Response('fixture') })
  assert.equal((await fx.get(prefix + '/policy')).status, 401)
  assert.equal(fx.requests.length, 0)
  provider.key = 'server-only'
  assert.deepEqual(await (await fx.get(prefix + '/policy')).json(), { proxied: true })
  const res = await fx.get(prefix + '/map/mapservice/swdx?T=elv_c&x=400&y=200&l=12')
  assert.equal(res.status, 200)
  assert.equal(fx.requests[0].url, 'https://t0.tianditu.gov.cn/mapservice/swdx?T=elv_c&x=400&y=200&l=12&tk=server-only')
})

test('catalog retains ion asset roles, terrain options and write-only connection references', () => {
  const source = { type: 'ion', name: 'World', connectionId: 'A_1', id: 'earth', assetId: 7, requestWaterMask: true, key: 'unused' }
  const config = normalizeConfig({ imagery: [source], terrain: [source, { ...source, id: 'bad', assetId: -1 }] })
  assert.deepEqual(config.terrain.find(s => s.id === 'earth'), { type: 'ion', name: 'World', connectionId: 'A_1', id: 'earth', assetId: 7, requestWaterMask: true })
  assert.ok(config.imagery.some(s => s.assetId === 7))
  assert.ok(!config.terrain.some(s => s.id === 'bad'))
})

test('legacy map URL key becomes a reference without damaging tile placeholders', () => {
  const map = { id: 'tiles', type: 'xyz', name: 'map', url: 'https://map.example.com/{z}/{x}/{y}?tk=private' }
  const id = legacyMapConnectionId('imagery', map)
  const config = migrateMapCatalog({ imagery: [map], settings: { imagery: 'tiles' } }, [{ id, configured: true }])
  const row = config.imagery.find(s => s.id === 'tiles')
  assert.equal(row.connectionId, id)
  assert.equal(row.url, 'https://map.example.com/{z}/{x}/{y}?tk={key}')
  assert.equal(config.settings.imagery, 'tiles')
})

test('ion direct returns the temporary asset grant and preserves native Cesium endpoint refresh', async t => {
  const fx = await fixture(t, { provider: connection, upstream: () => Response.json(endpoint) })
  const res = await fx.get(prefix + '/v1/assets/7/endpoint?access_token=')
  assert.deepEqual(await res.json(), endpoint)
  assert.equal(fx.requests[0].headers.Authorization, 'Bearer master')
  assert.equal(fx.requests[0].url, 'https://api.cesium.com/v1/assets/7/endpoint')
  assert.equal((await fx.get(prefix + '/assets/7/1.terrain')).status, 404)
})

test('proxy streams the next terrain tile using its scoped token and the original content negotiation', async t => {
  const fx = await fixture(t, {
    provider: { ...connection, proxy: 'system' },
    upstream: url => url.host === 'api.cesium.com' ? Response.json(endpoint) : new Response(new Uint8Array([1,2,3])),
  })
  const res = await fx.get(prefix + '/v1/assets/7/endpoint')
  const value = await res.json()
  assert.equal(value.url, prefix + '/assets/7/')
  assert.equal(value.accessToken, '')
  const tile = await fx.get(value.url + '1/2/3.terrain?v=2')
  assert.deepEqual([...new Uint8Array(await tile.arrayBuffer())], [1,2,3])
  assert.equal(fx.requests[1].url, 'https://tiles.example.org/assets/7/1/2/3.terrain?v=2')
  assert.equal(fx.requests[1].headers.Authorization, 'Bearer scoped')
  assert.equal(fx.requests.length, 2)
  assert.equal((await fx.get(prefix + '/assets/7/%252e%252e/secret')).status, 400)
  assert.equal(fx.requests.length, 2)
})

test('map connection resolves the stored origin, injects the saved credential and rejects paths outside its service', async t => {
  const fx = await fixture(t, {
    provider: { ...connection, type: 'map', url: 'https://maps.example.org/tms/' },
    upstream: () => new Response('tile'),
  })
  assert.equal((await (await fx.get(prefix + '/policy')).json()).proxied, true)
  assert.equal(await (await fx.get(prefix + '/map/tms/3/2/1.png?key=%7Bkey%7D')).text(), 'tile')
  assert.equal(fx.requests[0].url, 'https://maps.example.org/tms/3/2/1.png?key=master')
  assert.equal((await fx.get(prefix + '/map/other/3/2')).status, 403)
  assert.equal(fx.requests.length, 1)
})

test('ion errors distinguish invalid credentials and asset scope without returning upstream response bodies', async t => {
  for (const [status, error] of [[401, 'ion_token_invalid'], [403, 'ion_asset_forbidden']]) {
    const fx = await fixture(t, { provider: connection, upstream: () => new Response('master', { status }) })
    const response = await fx.get(prefix + '/v1/assets/7/endpoint')
    assert.equal(response.status, status)
    assert.deepEqual(await response.json(), { error })
  }
})


test('ion terrain, imagery and stable model links all resolve the configured account without a default-token fallback', async t => {
  const { imageryProvider, terrainProvider, tilesetResource, ionAssetLink } = await import('../src/client/api.js')
  t.mock.method(globalThis, 'fetch', async () => Response.json({ providerResourceBase: '/resource' }))
  const source = { connectionId: 'A_1', assetId: 71, type: 'ion', requestWaterMask: true }
  const calls = []
  const fromAssetId = (id, options) => { calls.push({ id, options }); return 'asset resource' }
  const Cesium = { IonResource: { fromAssetId }, IonImageryProvider: { fromAssetId },
    CesiumTerrainProvider: { fromUrl: (resource, options) => ({ resource, options }) } }
  assert.deepEqual(await terrainProvider(Cesium, source), { resource: 'asset resource', options: { requestWaterMask: true } })
  assert.equal(await imageryProvider(Cesium, source), 'asset resource')
  assert.equal(await tilesetResource(Cesium, ionAssetLink(source)), 'asset resource')
  const options = { accessToken: '', server: '/resource/A_1/' }
  assert.deepEqual(calls.map(call => call.options), [options, options, { ...options, queryParameters: { expected: '3DTILES' } }])
  assert.ok(calls.every(call => call.id === 71))
})

test('asset picker follows the opaque Link header and returns only catalog display fields', async t => {
  const fx = await fixture(t, { provider: connection, upstream: url => url.search
    ? Response.json({ items: [{ id: 2, type: 'TERRAIN', name: 'Terrain' }] })
    : Response.json({ items: [{ id: 1, type: 'IMAGERY', name: 'Image', privateField: 'hidden' }] },
      { headers: { Link: '</v1/assets?afterId=17>; rel="next"' } }) })
  const first = await (await fx.get(prefix + '/v1/assets')).json()
  assert.deepEqual(first.items, [{ id: 1, type: 'IMAGERY', name: 'Image' }])
  const second = await (await fx.get(prefix + '/v1/assets?cursor=' + first.nextPage)).json()
  assert.equal(second.items[0].id, 2)
  assert.equal(second.nextPage, null)
  assert.equal(fx.requests[1].url, 'https://api.cesium.com/v1/assets?afterId=17')
})

test('asset diagnostics only report a verified tile after reading decoded content', async () => {
  const { probeIonAsset } = await import('../src/client/scene/ion-diagnostics.js')
  const steps = []
  const deps = {
    loadMeta: () => ({ providerResourceBase: '/assets' }),
    fetch: () => Response.json({ type: 'IMAGERY' }),
    loadCesium: () => ({ Rectangle: { center: () => ({}) } }),
    imageryProvider: () => ({ tilingScheme: { positionToTileXY: () => ({ x: 0, y: 0 }) },
      requestImage: () => { steps.push('tile'); return { width: 256, height: 256 } } }),
  }
  const source = { type: 'ion', connectionId: 'ion', assetId: 1 }
  await probeIonAsset(source, 'imagery', undefined, () => steps.push('authorized'), deps)
  assert.deepEqual(steps, ['authorized', 'tile'])
  await assert.rejects(probeIonAsset(source, 'tiles3d', undefined, () => assert.fail(), deps), /wrongType/)
  deps.imageryProvider = () => ({ tilingScheme: { positionToTileXY: () => ({ x: 0, y: 0 }) }, requestImage: () => undefined })
  await assert.rejects(probeIonAsset(source, 'imagery', undefined, () => {}, deps), /noTile/)
  deps.fetch = () => Response.json({ type: '3DTILES' })
  deps.tilesetResource = () => ({ fetchJson: () => ({ root: { content: { uri: 'root.b3dm' } } }),
    getDerivedResource: () => ({ fetchArrayBuffer: () => new TextEncoder().encode('b3dm').buffer }) })
  await probeIonAsset(source, 'tiles3d', undefined, () => {}, deps)
})

test('a settings write refreshes active resources and replaces ion tilesets in place with a fresh endpoint', async t => {
  const { loadMeta } = await import('../src/client/api.js')
  t.mock.method(globalThis, 'fetch', async () => Response.json({ providerResourceBase: '/resource' }))
  await loadMeta(true)
  const { connectionChanged } = await import('../src/client/scene/connection-changes.js')
  const { watchViewerConnections } = await import('../src/client/scene/refresh-connections.js')
  const calls = []
  const old = { maximumScreenSpaceError: 8, style: { color: 'orange' }, customShader: {}, show: true }
  const layer = { id: 'layer-7', url: 'https://ion.cesium.com/assets/7#dsh-connection=account', visible: true, tileset: old }
  const finish = Promise.withResolvers()
  const next = {}
  const C = { IonResource: { fromAssetId: (asset, options) => { calls.push(options.server); return 'fresh-resource' } },
    Cesium3DTileset: { fromUrl: url => { assert.equal(url, 'fresh-resource'); return next } } }
  const source = { id: 'map', connectionId: 'account', type: 'ion', assetId: 1 }
  const viewer = { scene: { requestRender() {}, primitives: {
    add: value => assert.equal(value, next), remove: value => { assert.equal(value, old); finish.resolve() } } } }
  const ref = current => ({ current })
  const stop = watchViewerConnections({ viewerRef: ref(viewer), cesiumRef: ref(C), layersRef: ref([layer]),
    imageryRef: ref({ show: true }), rasterFramesRef: ref({}), analysisRef: ref({}), analysisCommandRef: ref(null),
    sourcesRef: ref({ settings: { imagery: 'map', terrain: 'map' }, imagery: [source], terrain: [source], rasterOverlays: [source] }),
    overlayLayersRef: ref({ getLayer: () => ({}), getFrame: () => 2, setFrame: (...args) => calls.push(args) }),
    applyImagery: () => calls.push('imagery'), applyTerrain: () => calls.push('terrain'),
    withTimeout: value => value, onError: err => finish.reject(err) })
  t.after(stop)
  connectionChanged('unrelated')
  assert.deepEqual(calls, [])
  connectionChanged('account')
  await finish.promise
  assert.deepEqual(calls, ['imagery', 'terrain', ['map', 2, true], '/resource/account/?revision=1'])
  assert.equal(layer.tileset, next)
  assert.equal(next.customShader, old.customShader)
  assert.equal(next.show, true)
})

test('external 3D Tiles keeps endpoint query credentials on the host for both proxy modes', async t => {
  for (const proxy of ['system', 'http://localhost:7890']) {
    const external = { type: '3DTILES', externalType: '3DTILES', attributions: [],
      options: { url: 'https://tiles.example.org/v1/3dtiles/root.json?key=grant' } }
    const fx = await fixture(t, { provider: { ...connection, proxy }, upstream: url =>
      url.host === 'api.cesium.com' ? Response.json(external) : new Response('tile') })
    const plan = await (await fx.get(prefix + '/v1/assets/7/endpoint')).json()
    assert.equal(plan.options.url, 'https://tiles.example.org/v1/3dtiles/root.json')
    assert.ok(!JSON.stringify(plan).includes('grant'))
    assert.equal(await (await fx.get(plan.dshProxyBase + '/v1/3dtiles/leaf.glb?session=s')).text(), 'tile')
    assert.equal(fx.requests.at(-1).url, 'https://tiles.example.org/v1/3dtiles/leaf.glb?session=s&key=grant')
    assert.equal(fx.requests.at(-1).headers.Authorization, undefined)
    assert.equal((await fx.get(plan.dshProxyBase + '/other/file')).status, 403)
  }
})
