import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeProxyUrl,
  parseWindowsProxyRegistry,
  resolveSystemProxyUrl,
} from '../src/host/system-proxy.js'
import {
  isGlobalTilesetLayer,
  maybeAutoLoadGlobalIon,
  syncGlobeVisibilityForGlobalTilesets,
} from '../src/client/scene/global-tileset.js'
import { flyToPlace3D } from '../src/client/scene/fly-target.js'

test('system-proxy parses env vars and Windows Internet Settings registry', async () => {
  assert.equal(normalizeProxyUrl('127.0.0.1:7897'), 'http://127.0.0.1:7897')
  assert.equal(normalizeProxyUrl('http=127.0.0.1:7890;https=127.0.0.1:7897'), 'http://127.0.0.1:7897')
  assert.equal(
    parseWindowsProxyRegistry('ProxyEnable    REG_DWORD    0x1\nProxyServer    REG_SZ    127.0.0.1:7897'),
    'http://127.0.0.1:7897',
  )
  assert.equal(
    parseWindowsProxyRegistry('ProxyEnable    REG_DWORD    0x0\nProxyServer    REG_SZ    127.0.0.1:7897'),
    '',
  )
  const detected = await resolveSystemProxyUrl({
    env: {},
    platform: 'win32',
    now: () => Date.now() + 99_999,
    exec: async () => ({
      stdout: '    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    127.0.0.1:7897\n',
    }),
  })
  assert.equal(detected, 'http://127.0.0.1:7897')
})

test('global-tileset hides globe when Google 3D Tiles is visible and restores when hidden', async () => {
  const viewer = { scene: { globe: { show: true } } }
  const googleLayer = {
    visible: true,
    url: 'https://ion.cesium.com/assets/2275207#dsh-connection=ion',
    tileset: { boundingSphere: { radius: 6_378_137 } },
  }
  const localLayer = {
    visible: true,
    url: 'https://example.com/tileset.json',
    tileset: { boundingSphere: { radius: 400 } },
  }

  assert.equal(isGlobalTilesetLayer(googleLayer), true)
  assert.equal(isGlobalTilesetLayer(localLayer), false)

  assert.equal(syncGlobeVisibilityForGlobalTilesets(viewer, [localLayer, googleLayer]), false)
  assert.equal(viewer.scene.globe.show, false)

  googleLayer.visible = false
  assert.equal(syncGlobeVisibilityForGlobalTilesets(viewer, [localLayer, googleLayer]), true)
  assert.equal(viewer.scene.globe.show, true)

  // maybeAutoLoadGlobalIon only loads when autoLoadGlobal3d=true and ion is configured
  const loaded = []
  const origFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({ providers: [{ id: 'ion', enabled: true, configured: true }] })
  try {
    assert.equal(
      await maybeAutoLoadGlobalIon({
        catalog: { config: { settings: { autoLoadGlobal3d: false } } },
        meta: { placesUrl: '/places' },
        layers: [],
        loadTileset: async (...args) => loaded.push(args),
      }),
      false,
    )
    assert.equal(
      await maybeAutoLoadGlobalIon({
        catalog: { config: { settings: { autoLoadGlobal3d: true } } },
        meta: { placesUrl: '/places' },
        layers: [],
        loadTileset: async (...args) => loaded.push(args),
      }),
      true,
    )
    assert.equal(loaded.length, 1)
    assert.match(loaded[0][0], /assets\/2275207#dsh-connection=ion/)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('flyToPlace3D uses an oblique 3D camera pose south of the target', () => {
  const flights = []
  const Cesium = { Cartesian3: { fromDegrees: (lon, lat, height) => ({ lon, lat, height }) } }
  const viewer = { camera: { flyTo: (opts) => flights.push(opts) } }
  assert.equal(flyToPlace3D(viewer, Cesium, { name: '维多利亚港', lon: 114.171, lat: 22.293 }), true)
  assert.equal(flights.length, 1)
  assert.ok(flights[0].destination.lat < 22.293)
  assert.ok(flights[0].orientation.pitch < -0.4 && flights[0].orientation.pitch > -0.8)
})
