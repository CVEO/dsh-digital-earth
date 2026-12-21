import assert from 'node:assert/strict'
import { test } from 'node:test'
import { showNearbyMarkers, focusNearbyMarker } from '../src/client/scene/place-marker.js'
import { createNearbyAnalysis } from '../src/host/place-nearby.js'
import { includePlaceReferences } from '../src/host/place-reference.js'

test('enterprise result pages survive rate limits and the former global display cap', async () => {
  const center = [112.28, 30.01]
  const requestPages = []
  let attempts = 0
  const streets = Array.from({ length: 70 }, (_, index) => ({ type: 'node', id: index + 1,
    lon: center[0] + index / 100000, lat: center[1], tags: { place: 'hamlet' } }))
  const analyze = createNearbyAnalysis(async () => Response.json({ elements: streets }), Date.now)
  const company = { name: '样本纺织有限公司', poiId: 'company', lon: center[0], lat: center[1] + 0.012 }
  const factory = { name: '样本工厂', poiId: 'factory', lon: center[0], lat: center[1] + 0.013 }
  const result = await analyze({ center, radius: 3000 }, async (_, scope, signal, page) => {
    if (scope.types === '170300') return { results: [factory] }
    if (scope.types !== '170200') return { results: [] }
    requestPages.push(page)
    if (++attempts === 1) throw Object.assign(new Error('rate'), { code: 'rate' })
    if (page === 1) return { results: [], nextPage: 2 }
    return { results: [company, company] }
  })
  assert.deepEqual(requestPages, [1, 1, 2])
  assert.equal(result.sources.amap.status, 'ok')
  assert.equal(result.rows.length, 72)
  assert.deepEqual(result.rows.slice(-2).map(row => [row.name, row.group]), [[company.name, 'company'], [factory.name, 'industrial']])
})

test('Danshui is kept separate from the Henan hit and has a mapped channel line', () => {
  const henan = { name: '丹水河', coordinates: [111.9, 33], adcode: '411325', match_kind: 'exact' }
  const out = includePlaceReferences({ query: '丹水河' }, { results: [henan] })
  assert.equal(out.results.length, 2)
  assert.equal(out.results[0], henan)
  const ref = out.results[1]
  assert.match(ref.name, /民生四路/)
  assert.deepEqual(ref.coordinates, [112.28446, 30.01097])
  assert.ok(ref.reference_line.some(([lon, lat]) => lon === ref.lon && lat === ref.lat))
  assert.equal(includePlaceReferences({ query: '丹水河', region: '411325' }, { results: [henan] }).results.length, 1)
})

test('context finds a real mapped bridge fixture within 1 km without pulling in a 1.2 km factory', async () => {
  const center = [112.28423, 30.01119]
  const requests = []
  const run = createNearbyAnalysis(async url => {
    requests.push(url.searchParams.get('data'))
    return Response.json({ elements: url.searchParams.get('data').includes('[bridge=yes]')
      ? [{ type: 'way', id: 793504581, center: { lon: 112.28438, lat: 30.01123 }, tags: { bridge: 'yes', highway: 'tertiary' } }] : [] })
  }, Date.now)
  const lookup = async (_, scope) => ({ results: scope.types === '170300' ? [{ poiId: 'f', lon: 112.2967, lat: 30.01119, name: '测试工厂' }] : [] })
  const narrow = await run({ center, radius: 1000, includeContext: true }, lookup)
  assert.deepEqual(narrow.rows.map(x => [x.id, x.group]), [['osm:way:793504581', 'transport']])
  assert.ok(narrow.rows[0].meters < 1000)
  const wide = await run({ center, radius: 3000, includeContext: true }, lookup)
  assert.equal(wide.rows.find(x => x.id === 'amap:f').group, 'industrial')
  assert.ok(wide.rows.find(x => x.id === 'amap:f').meters > 1000)
  const revisited = await run({ center, radius: 1000 }, lookup)
  assert.deepEqual(revisited.rows, narrow.rows)
  assert.equal(requests.length, 2)
})

test('adding, jumping and clearing nearby pins never removes the river anchor', () => {
  const layer = new Map([['digital-earth-selected-place', { name: 'river' }]])
  const viewer = {
    camera: { flyTo() {}, positionCartographic: { height: 800 } },
    entities: { add: entity => layer.set(entity.id, entity), getById: id => layer.get(id), removeById: id => layer.delete(id) },
    scene: { requestRender() {} },
  }
  const Cesium = {
    Cartesian3: { fromDegrees: (...x) => x },
    VerticalOrigin: { BOTTOM: 1 }, HeightReference: { CLAMP_TO_GROUND: 1 },
    Color: { fromCssColorString: color => color }, PinBuilder: class { fromColor(color) { return color } },
  }
  const rows = [{ id: 'amap:1', name: '厂', lon: 112, lat: 30, group: 'industrial' },
    { id: 'osm:2', name: '桥', lon: 112.005, lat: 30.002, group: 'context' },
    { id: 'invalid', lon: Infinity, lat: 0 }]
  showNearbyMarkers(viewer, Cesium, [...rows, rows[0]])
  assert.equal(layer.size, 3)
  assert.equal(focusNearbyMarker(viewer, Cesium, rows[1]), true)
  assert.equal(layer.get('digital-earth-nearby:osm:2').billboard.scale, 1.45)
  assert.equal(layer.get('digital-earth-selected-place').name, 'river')
  showNearbyMarkers(viewer, Cesium, [])
  assert.deepEqual([...layer.keys()], ['digital-earth-selected-place'])
})

test('nearby analysis keeps factories, outfalls, farms, villages and bridges distinct', async () => {
  const center = [112.28423, 30.01119]
  let query
  const run = createNearbyAnalysis(async url => {
    query = url.searchParams.get('data')
    return Response.json({elements: [
      { type: 'node', id: 70, lon: center[0], lat: center[1], tags: { man_made: 'outfall' }},
      { type: 'way', id: 71, center: { lon: center[0], lat: center[1] + .001 }, tags: {landuse:'aquaculture'} },
      { type: 'node', id: 72, lon: center[0], lat: center[1] + .002, tags: {place:'village',name:'某村'} },
      { type: 'way', id: 73, center: { lon: center[0], lat: center[1] + .003 }, tags: {bridge:'yes',highway:'tertiary'} },
    ]})
  }, Date.now)
  const data = await run({center, radius: 1000}, async (_, scope) => ({
    results: scope.types === '170300' ? [{poiId:'1',name:'附近工厂',lon:center[0],lat:center[1] + .004}] : [],
  }))
  assert.deepEqual(data.rows.map(row => row.group), ['outfall','farm','context','transport','industrial'])
  assert.match(query, /bridge=yes/)
})
