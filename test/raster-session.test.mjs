import test from 'node:test'
import assert from 'node:assert/strict'
import { allowsRasterOutput } from '../src/client/scene/raster-usage.js'
import { checkRasterCoverage, waitForRasterFrame } from '../src/client/scene/raster-coverage.js'
import { createRasterSession, hasRasterSplit } from '../src/client/scene/raster-session.js'

function setup() {
  const list = []
  const events = new Set()
  const viewer = {
    scene: { splitPosition: 0.3, requestRender() {} },
    camera: { moveEnd: { addEventListener(fn) { events.add(fn); return () => events.delete(fn) } } },
    imageryLayers: {
      get: i => list[i], get length() { return list.length },
      addImageryProvider(provider, index = list.length) {
        const layer = { provider, splitDirection: 0 }
        list.splice(index, 0, layer)
        return layer
      },
      indexOf: layer => list.indexOf(layer),
      remove: layer => list.splice(list.indexOf(layer), 1),
    },
  }
  const Cesium = { SplitDirection: { LEFT: -1, RIGHT: 1, NONE: 0 } }
  const record = { rasterContext: () => ({ viewer, Cesium }) }
  const open = () => createRasterSession(record, (_, source) => source.result)
  return { viewer, list, open, events, record }
}
const xyz = result => ({ type: 'xyz', url: 'https://example.org/{z}/{x}/{y}', result })

test('a single georeferenced image requires a rectangle', async () => {
  const session = setup().open()
  const image = { type: 'single', url: 'https://example.org/image', result: 1 }
  await assert.rejects(session.set('bad', image), /invalid_raster/)
  await session.set('photo', { ...image, bounds: [112, 37, 113, 38] })
  session.dispose()
})

test('local WMTS requires a same-origin tile route without a connection', async () => {
  const session = setup().open()
  const url = '/api/test-map/tiles?z={TileMatrix}&x={TileCol}&y={TileRow}'
  const source = { type: 'wmts', url, result: 1 }
  await session.set('local', source)
  for (const patch of [{ connectionId: 'private' }, { url: '/' + url },
    { url: '/api/test-map/catalog' }, { url: url + '&url=https://other.example/' }]) {
    await assert.rejects(session.set('bad', { ...source, ...patch }), /invalid_raster/)
  }
  session.dispose()
})

test('temporary raster pair keeps order, rejects competing splits and restores on cleanup', async () => {
  const { open, viewer, list, events, record } = setup()
  const a = open(), b = open()
  a.onViewSettled(() => {})
  await a.set('a', xyz(1))
  await a.set('b', xyz(2))
  await b.set('a', xyz(3))
  a.compare('a', 'b', 0.8)
  assert.throws(() => b.compare('a'), /in_use/)
  await a.set('a', xyz(4))
  assert.deepEqual(list.map(l => [l.provider, l.splitDirection]), [[4,-1],[2,1],[3,0]])
  assert.equal(viewer.scene.splitPosition, 0.8)
  a.dispose()
  a.dispose()
  assert.equal(events.size, 0)
  assert.equal(viewer.scene.splitPosition, 0.3)
  assert.equal(hasRasterSplit(viewer), false)
  assert.equal(list.length, 1)
  assert.equal(record.rasters.size, 1)
  b.dispose()
})

test('stale providers cannot overwrite newer requests or revive closed sessions', async () => {
  const { open, list } = setup()
  const api = open()
  const first = Promise.withResolvers()
  const stale = api.set('a', xyz(first.promise))
  await api.set('a', xyz(2))
  first.resolve(1)
  assert.equal(await stale, false)
  await assert.rejects(api.set('a', xyz(Promise.reject(Error('failed')))))
  assert.equal(list[0].provider, 2)
  const late = api.set('a', xyz(3))
  api.dispose()
  assert.equal(await late, false)
  assert.equal(list.length, 0)
})

test('two sides commit together and visible rights follow replacements', async () => {
  const { open, viewer, list } = setup()
  const session = open()
  const locked = { ...xyz('A'), usage: { capture: false, report: false, analysis: false } }
  await session.setPair('a', locked, 'b', xyz('B'), 0.35)
  assert.equal(allowsRasterOutput(viewer, 'report'), false)
  await assert.rejects(session.setPair('a', xyz('AA'), 'b', xyz(Promise.reject(Error('offline')))))
  assert.deepEqual(list.map(layer => layer.provider), ['A', 'B'])
  assert.equal(viewer.scene.splitPosition, 0.35)
  await session.setPair('a', xyz('AA'), 'b', xyz('BB'))
  assert.deepEqual(list.map(layer => layer.provider), ['AA', 'BB'])
  assert.equal(allowsRasterOutput(viewer, 'report'), true)
  const deferred = Promise.withResolvers()
  const stale = session.setPair('a', xyz(deferred.promise), 'b', xyz('old'))
  await session.set('a', xyz('new'))
  deferred.resolve(0)
  assert.equal(await stale, false)
  assert.deepEqual(list.map(layer => layer.provider), ['new', 'BB'])
  session.dispose()
})

test('coverage rejects missing centre or extent before requesting tiles', async () => {
  await assert.rejects(checkRasterCoverage(null, null, {}), /no_view/)
  const C = { Rectangle: { contains: () => false }, Cartographic: { fromDegrees: () => ({}) } }
  await assert.rejects(checkRasterCoverage({ rectangle: {} }, { lon: 116, lat: 30 }, C), /no_coverage/)
})

test('a staged raster waits for its visible GPU textures, independently of other slow layers', async () => {
  const layer = {}, backdrop = {}, other = {}
  let onFrame, ready = [], removed = 0
  const imagery = [{ loadingImagery: { imageryLayer: other } }, { loadingImagery: { imageryLayer: layer } }]
  const viewer = {
    scene: {
      globe: { tilesLoaded: false, _surface: { _tilesToRender: [{ data: { imagery } }] } },
      postRender: { addEventListener(fn) { onFrame = fn; return () => { removed++ } } },
      requestRender() {},
    },
    canvas: { clientWidth: 400, clientHeight: 200 },
    camera: { getPickRay: center => center },
    imageryLayers: { pickImageryLayers: () => ready },
  }
  const C = { Cartesian2: class {} }
  const control = new AbortController()
  const waiting = waitForRasterFrame(viewer, C, [{ layer, backdrop }], control.signal)
  ready = [layer, backdrop]
  onFrame()
  assert.equal(removed, 0)
  imagery.pop()
  ready = [layer]
  onFrame()
  assert.equal(removed, 0)
  ready.push(backdrop)
  onFrame()
  await waiting
  assert.equal(removed, 1)
  const cancelled = waitForRasterFrame(viewer, C, [{ layer }], control.signal)
  control.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  assert.equal(removed, 2)
})

test('aborting an unresponsive provider settles immediately and preserves the displayed frame', async () => {
  const { open, list } = setup()
  const api = open()
  await api.set('a', xyz('shown'))
  const pending = Promise.withResolvers()
  const control = new AbortController()
  const change = api.set('a', xyz(pending.promise), 1, { signal: control.signal })
  control.abort()
  await assert.rejects(change, { name: 'AbortError' })
  pending.resolve('late')
  assert.deepEqual(list.map(layer => layer.provider), ['shown'])
  api.dispose()
})

test('moving the sampled centre cancels a covered replacement and leaves the prior edition visible', async () => {
  const { open, viewer, list, record, events } = setup()
  const C = record.rasterContext().Cesium
  Object.assign(C, { Cartesian2: class {}, Rectangle: { computeWidth: () => 1 }, Math: { toDegrees: n => n } })
  let longitude = 114
  viewer.canvas = { clientWidth: 400, clientHeight: 300 }
  viewer.scene.globe = { ellipsoid: { cartesianToCartographic: () => ({ longitude, latitude: 30 }) } }
  Object.assign(viewer.camera, { computeViewRectangle: () => ({}), pickEllipsoid: () => ({}) })
  const api = open()
  await api.set('frame', xyz('current'))
  const slow = Promise.withResolvers()
  const change = api.set('frame', xyz(slow.promise), 1, { coverage: true })
  longitude = 115
  for (const moved of events) moved()
  await assert.rejects(change, /raster_view_changed/)
  slow.resolve('late')
  assert.equal(events.size, 0)
  assert.deepEqual(list.map(layer => layer.provider), ['current'])
  api.dispose()
})
