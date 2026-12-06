import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('./helpers/react-stub-loader.mjs', import.meta.url)

const { compactBoundsText, createAskAgent, describeScene } = await import('../src/client/scene/ask-agent.js')
const { selectionContext } = await import('../src/client/scene/selection-context.js')
const { createVectorExport } = await import('../src/client/scene/vector-export-service.js')
const { buildBuildingAskSelection, buildBuildingFeatureCollection, downloadBuildingGeoJson } = await import('../src/client/scene/building-export.js')

const t = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key)

function makePolygonRing(vertices = 30) {
  const ring = []
  for (let i = 0; i < vertices; i += 1) {
    const angle = (i / vertices) * Math.PI * 2
    ring.push([
      Number((114.18384 + Math.cos(angle) * 0.00028).toFixed(6)),
      Number((22.30315 + Math.sin(angle) * 0.00025).toFixed(6)),
    ])
  }
  ring.push([ring[0][0], ring[0][1]])
  return ring
}

const sampleCard = {
  point: { lon: 114.1838412, lat: 22.3031523, surface_height_m: 145.2 },
  roofHeightM: 145.2,
  groundHeightM: 5.1,
  identity: { kind: 'tileset', name: null, properties: [] },
  layer: { name: 'Survey mesh' },
  facts: [{ key: 'object_height', value: 140.1 }],
  footprintRing: makePolygonRing(30),
}

const sampleMetrics = {
  heightM: 140.1,
  roofHeightM: 145.2,
  groundHeightM: 5.1,
  groundSource: 'terrain',
}

const samplePlace = {
  name: '海滨南岸 6 座',
  address: '香港红磡湾爱景街 8 号',
  district: '九龙城区',
  levels: 42,
  provider: 'OpenStreetMap',
  providerType: 'nominatim',
  matchedBuildingName: '海滨南岸 6 座', footprintSource: 'osm_containing_building', footprintRing: makePolygonRing(30),
}

test('compactBoundsText & describeScene summarize multi-vertex polygons without dumping raw arrays', () => {
  const ring = makePolygonRing(30)
  const bounds = compactBoundsText(ring, t)
  assert.match(bounds, /→/)
  assert.match(bounds, /"n":30/)
  assert.doesNotMatch(bounds, /\[\[/)

  const text = describeScene({
    kind: 'area',
    ring,
    area_m2_approx: 980,
    perimeter_m_approx: 132,
  }, t)
  assert.doesNotMatch(text, /\[\[114\./)
  assert.match(text, /draft\.bounds/)
  assert.match(text, /"n":30/)
})

test('buildBuildingFeatureCollection creates valid Polygon GeoJSON and Point fallback', () => {
  const built = buildBuildingFeatureCollection({ card: sampleCard, place: samplePlace, metrics: sampleMetrics })
  assert.ok(built)
  assert.equal(built.filename, '海滨南岸-6-座.geojson')
  assert.equal(built.geojson.type, 'FeatureCollection')
  const [feature] = built.geojson.features
  assert.equal(feature.geometry.type, 'Polygon')
  assert.equal(feature.geometry.coordinates[0].length, 31)
  assert.equal(feature.properties.name, '海滨南岸 6 座')
  assert.equal(feature.properties.levels, 42)
  assert.equal(feature.properties.above_neighbor_min_m, 140.1)
  assert.equal(feature.properties.surface_height_m, 145.2)
  assert.equal(feature.properties.height_reference, 'WGS84_ellipsoid')
  assert.ok(feature.properties.area_m2 > 0)
  assert.ok(feature.properties.perimeter_m > 0)
  assert.equal(feature.properties.footprint_source, 'osm_containing_building')

  const pointBuilt = buildBuildingFeatureCollection({
    card: { ...sampleCard, footprintRing: null },
    place: { name: '公园', provider: 'amap' },
    metrics: sampleMetrics,
  })
  assert.equal(pointBuilt.geojson.features[0].geometry.type, 'Point')
  assert.equal(pointBuilt.geojson.features[0].properties.name, null)
  assert.equal(pointBuilt.geojson.features[0].properties.nearby_name, '公园')
  assert.deepEqual(pointBuilt.geojson.features[0].geometry.coordinates, [114.183841, 22.303152, 145.2])
  assert.equal(pointBuilt.geojson.features[0].properties.footprint_source, 'point_fallback')
})

test('buildBuildingAskSelection feeds selectionContext & describeScene cleanly', () => {
  const selection = buildBuildingAskSelection({ card: sampleCard, place: samplePlace, metrics: sampleMetrics })
  assert.equal(selection.kind, 'building')
  const ctx = selectionContext(selection)
  assert.equal(ctx.name, '海滨南岸 6 座')
  assert.equal(ctx.levels, 42)
  const text = describeScene(ctx, t)
  assert.match(text, /draft\.kind\.building/)
  assert.match(text, /海滨南岸 6 座/)
  assert.match(text, /香港红磡湾爱景街 8 号/)
  assert.match(text, /42F/)
  assert.match(text, /selection\.kpiHeight 140.1 m/)
  assert.doesNotMatch(text, /\[\[114\./)
})

test('createAskAgent previews the selection in its source session', async () => {
  let openCount = 0
  const askAgent = createAskAgent({
    getViewer: () => null,
    getLayers: () => ['Google Photorealistic 3D Tiles'],
    getSession: () => 'session-active',
    onPreview: (draft) => { assert.equal(draft.session, 'session-active'); openCount += 1 },
    t,
    showToast() {},
  })
  await askAgent.askSelection(buildBuildingAskSelection({ card: sampleCard, place: samplePlace, metrics: sampleMetrics }))
  assert.equal(openCount, 1)
})

test('createVectorExport.send opens conversation after sending vector to chat', async () => {
  let openCount = 0
  const service = createVectorExport({
    stateRef: {
      current: {
        drawCommands: [{
          geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Building' }, geometry: { type: 'Point', coordinates: [114.18, 22.30] } }] },
        }],
        measureCommands: [],
      },
    },
    getMeta: () => ({ exportVectorChatUrl: '/export/vector/chat/token', injectUrl: '/inject/token' }),
    getSession: () => 'session-active',
    openConversation: () => { openCount += 1 },
    showToast() {},
    t,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ ok: true, injected: true, attached: true, path: 'C:/tmp/test.geojson', count: 1 }),
    }),
  })
  const receipt = await service.send()
  assert.equal(receipt.attached, true)
  assert.equal(openCount, 1)
})

test('downloadBuildingGeoJson notifies when surface point is missing', () => {
  const toasts = []
  const ok = downloadBuildingGeoJson({ card: null, place: null, t, showToast: (msg) => toasts.push(msg) })
  assert.equal(ok, false)
  assert.deepEqual(toasts, ['selection.noSurface'])
})

test('native heights retain provenance in evidence and use 2D GeoJSON coordinates', () => {
  for (const height of [null, 0, -17]) {
    const point = { lon: 114, lat: 30, surface_height_m: height, height_reference: 'source_native',
      height_source: 'Tianditu', height_status: height === null ? 'unavailable' : 'sampled' }
    const card = { point }
    const feature = buildBuildingFeatureCollection({ card }).geojson.features[0]
    assert.deepEqual(feature.geometry.coordinates, [114, 30])
    assert.equal(feature.properties.surface_height_m, height)
    assert.equal(feature.properties.height_reference, 'source_native')
    const context = selectionContext(buildBuildingAskSelection({ card }))
    assert.equal(context.height_source, 'Tianditu')
    assert.equal(context.height_m, height)
  }
})
