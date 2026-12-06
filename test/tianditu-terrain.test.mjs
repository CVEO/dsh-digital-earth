import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateSync } from 'node:zlib'
import Cesium from '../vendor/cesium/index.cjs'
import { createTiandituTerrain } from '../src/client/scene/tianditu-terrain.js'

test('Tianditu DEM uses geographic tiles, metre heights and a finite sampling level', async () => {
  const samples = Buffer.alloc(150 * 150 * 2)
  samples.writeInt16LE(-36, 0)
  samples.writeInt16LE(1823, samples.length - 2)
  let target
  const request = new Cesium.Request()
  const resource = { getDerivedResource(options) {
    target = options
    return { fetchArrayBuffer: () => Promise.resolve(deflateSync(samples)) }
  } }
  const terrain = createTiandituTerrain(Cesium, resource)
  const overview = await terrain.requestTileGeometry(0, 0, 0)
  assert.equal(target, undefined)
  assert.ok(overview.isChildAvailable(0, 0, 0, 0))
  const x = 3350, y = 775, level = 11
  const tile = await terrain.requestTileGeometry(x, y, level, request)
  assert.deepEqual(target, { queryParameters: { T: 'elv_c', x, y, l: 12 }, request })
  assert.equal(tile.isChildAvailable(x, y, x * 2, y * 2), false)
  const rect = terrain.tilingScheme.tileXYToRectangle(x, y, level)
  assert.equal(tile.interpolateHeight(rect, rect.west, rect.north), -36)
  assert.equal(tile.interpolateHeight(rect, rect.east, rect.south), 1823)
  const center = Cesium.Rectangle.center(rect)
  assert.equal(terrain.availability.computeMaximumLevelAtPosition(center), level)
  assert.equal(terrain.getTileDataAvailable(x, y, level), true)
  assert.equal(terrain.getTileDataAvailable(x * 2, y * 2, level + 1), false)
})

test('elevation tile scheduler throttling and invalid upstream responses are preserved', async () => {
  let response
  const terrain = createTiandituTerrain(Cesium, {
    getDerivedResource: () => ({ fetchArrayBuffer: () => response }),
  })
  assert.equal(terrain.requestTileGeometry(0, 0, 5), undefined)
  response = Promise.resolve(new TextEncoder().encode('denied'))
  await assert.rejects(terrain.requestTileGeometry(0, 0, 5), /Invalid Tianditu/)
  response = Promise.resolve(deflateSync(Buffer.alloc(8)))
  await assert.rejects(terrain.requestTileGeometry(0, 0, 5), /Incomplete Tianditu/)
})

test('empty service responses and overview geometry never become measured zeros', async () => {
  const { createHeightService } = await import('../src/client/analysis/height-service.js')
  const point = Cesium.Cartographic.fromDegrees(-104.99, 39.74)
  let payload = new ArrayBuffer(0)
  const terrain = createTiandituTerrain(Cesium, {
    getDerivedResource: () => ({ fetchArrayBuffer: async () => payload }),
  })
  async function load(level) {
    const { x, y } = terrain.tilingScheme.positionToTileXY(point, level)
    return terrain.requestTileGeometry(x, y, level)
  }
  const service = () => createHeightService({ Cesium, viewer: { scene: { globe: {
    terrainProvider: terrain, getHeight: () => 0,
  } } } })
  await load(2)
  assert.deepEqual(terrain.sampleLoadedTerrain(point), { height: null, status: 'pending' })
  const blank = await load(8)
  assert.equal(blank.interpolateHeight(), undefined)
  assert.deepEqual(terrain.sampleLoadedTerrain(point), { height: null, status: 'unavailable', level: 8 })
  assert.equal(await service().sample(point, { mode: 'terrain' }), null)
  payload = new Int16Array(150 * 150).fill(-37).buffer
  await load(6)
  assert.equal(terrain.sampleLoadedTerrain(point).height, null)
  payload = new Int16Array(150 * 150).buffer
  await load(10)
  assert.equal(terrain.sampleLoadedTerrain(point).height, 0)
  assert.equal((await service().sample(point, { mode: 'terrain' })).height, 0)
  payload = new ArrayBuffer(0)
  const detailed = await service().sampleMany([point], { mode: 'terrain' })
  assert.deepEqual(detailed.values, [null])
})

test('invalid DEM samples remain missing after visual smoothing', async () => {
  const dem = new Int16Array(150 * 150).fill(-32768)
  dem[0] = 0
  const terrain = createTiandituTerrain(Cesium, { getDerivedResource: () => ({ fetchArrayBuffer: async () => dem.buffer }) })
  const tile = await terrain.requestTileGeometry(80, 12, 8)
  const rect = terrain.tilingScheme.tileXYToRectangle(80, 12, 8)
  assert.equal(tile.interpolateHeight(rect, rect.west, rect.north), 0)
  assert.equal(tile.interpolateHeight(rect, rect.east, rect.south), undefined)
  assert.equal(terrain.sampleLoadedTerrain(Cesium.Rectangle.center(rect)).height, null)
})
