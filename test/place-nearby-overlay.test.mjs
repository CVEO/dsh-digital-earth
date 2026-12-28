import assert from 'node:assert/strict'
import { test } from 'node:test'
import { showNearbyMarkers, focusNearbyMarker, pickNearbyMarker, subscribeNearbyPick } from '../src/client/scene/place-marker.js'
import { smoothPolylineCoords } from '../src/client/scene/place-marker-svg.js'
import {
  buildEntityLookupBrief, buildNearbySpatialBrief, buildRiverCorridorRing, distanceToRiverMeters,
} from '../src/client/nearby-water-audit.js'
import { createNearbyAnalysis } from '../src/host/place-nearby.js'
import { scopedAmapRequest } from '../src/host/amap-scope.js'
import { includePlaceReferences } from '../src/host/place-reference.js'

test('enterprise result pages survive rate limits and the former global display cap', async () => {
  const center = [112.28, 30.01]
  const requestPages = []
  let attempts = 0
  const streets = Array.from({ length: 70 }, (_, index) => ({ type: 'node', id: index + 1,
    lon: center[0] + index / 100000, lat: center[1], tags: { place: 'hamlet' } }))
  const analyze = createNearbyAnalysis(async () => Response.json({ elements: streets }), Date.now)
  const company = { name: '样本商贸有限公司', poiId: 'company', lon: center[0], lat: center[1] + 0.012 }
  const textile = { name: '样本纺织有限公司', poiId: 'textile', lon: center[0], lat: center[1] + 0.0125 }
  const factory = { name: '样本工厂', poiId: 'factory', lon: center[0], lat: center[1] + 0.013 }
  const result = await analyze({ center, radius: 3000 }, async (_, scope, signal, page) => {
    if (scope.types === '170300') return { results: [factory] }
    if (scope.types !== '170200') return { results: [] }
    requestPages.push(page)
    if (++attempts === 1) throw Object.assign(new Error('rate'), { code: 'rate' })
    if (page === 1) return { results: [], nextPage: 2 }
    return { results: [company, company, textile] }
  })
  assert.deepEqual(requestPages, [1, 1, 2])
  assert.equal(result.sources.amap.status, 'ok')
  assert.equal(result.rows.length, 73)
  assert.deepEqual(result.rows.slice(-3).map(row => [row.name, row.group]),
    [[company.name, 'company'], [textile.name, 'industrial'], [factory.name, 'industrial']])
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

test('nearby analysis filters intersection noise while keeping parking for general view, classifies water-risk industries, merges near duplicates, and labels unnamed OSM', async () => {
  const center = [112.28446, 30.01097]
  const run = createNearbyAnalysis(async () => Response.json({
    elements: [
      { type: 'way', id: 901, center: { lon: center[0] + 0.0009, lat: center[1] + 0.0001 }, tags: { man_made: 'wastewater_plant' } },
      { type: 'way', id: 902, center: { lon: center[0] + 0.002, lat: center[1] }, tags: { waterway: 'drain' } },
      { type: 'way', id: 903, center: { lon: center[0] + 0.003, lat: center[1] }, tags: { bridge: 'yes', highway: 'motorway', name: '沙公高速' } },
      { type: 'way', id: 904, center: { lon: center[0] + 0.0035, lat: center[1] }, tags: { bridge: 'yes', highway: 'motorway', name: '沙公高速' } },
    ],
  }), Date.now)
  const data = await run({ center, radius: 1000, language: 'zh' }, async (term, scope) => {
    if (term === '污水处理厂') {
      return { results: [{ poiId: 'w1', name: '某污水处理厂', typeLabel: '生活服务;污水处理厂', lon: center[0] + 0.00015, lat: center[1] + 0.0001 }] }
    }
    if (scope.types === '170200') {
      return {
        results: [
          { poiId: 'i1', name: '湖北小弟钒业有限公司', typeLabel: '公司企业;公司;冶炼', lon: center[0] + 0.001, lat: center[1] },
          { poiId: 'i2', name: '湖北齐力聚合材料有限公司', typeLabel: '公司企业;公司', lon: center[0] + 0.0011, lat: center[1] },
          { poiId: 'n1', name: '湖北齐力聚合材料有限公司地上停车场', typeLabel: '交通设施服务;停车场;公共停车场', lon: center[0] + 0.0012, lat: center[1] },
          { poiId: 'n2', name: '观绿路与民生四路交叉口', typeLabel: '地名地址信息;交通地名;路口名', lon: center[0] + 0.0005, lat: center[1] },
        ],
      }
    }
    return { results: [] }
  })
  assert.equal(data.rows.length, 6)
  assert.equal(data.rows.some(r => r.name?.includes('交叉口')), false)
  assert.equal(data.rows.find(r => r.id === 'amap:n1').group, 'transport')
  assert.equal(data.rows.filter(r => r.name === '沙公高速').length, 1)
  const waste = data.rows.find(r => r.group === 'waste')
  assert.equal(waste.name, '某污水处理厂')
  assert.deepEqual(waste.mergedSources, ['amap', 'osm'])
  assert.equal(waste.poiId, 'w1')
  assert.equal(waste.sourceUrl, 'https://ditu.amap.com/place/w1')
  assert.equal(waste.osmUrl, 'https://www.openstreetmap.org/way/901')
  assert.equal(waste.osmTags?.man_made, 'wastewater_plant')
  assert.equal(data.rows.find(r => r.id === 'amap:i1').group, 'industrial')
  assert.equal(data.rows.find(r => r.id === 'amap:i1').typeLabel, '公司企业;公司;冶炼')
  assert.equal(data.rows.find(r => r.id === 'amap:i2').group, 'industrial')
  assert.equal(data.rows.find(r => r.id === 'osm:way:902').category, '排水沟渠')
  const curved = smoothPolylineCoords([[112.28, 30.01], [112.281, 30.011], [112.283, 30.0115]], 4)
  assert.equal(curved.length, 9)
})

test('picking a nearby marker notifies listener and highlights the entity', () => {
  const layer = new Map()
  const viewer = {
    entities: { add: e => layer.set(e.id, e), getById: id => layer.get(id), removeById: id => layer.delete(id) },
    scene: {
      requestRender() {},
      pick: () => ({ id: layer.get('digital-earth-nearby:amap:1') }),
    },
  }
  const Cesium = {
    Cartesian3: { fromDegrees: (...x) => x, fromDegreesArray: arr => arr },
    Cartesian2: class { constructor(x, y) { this.x = x; this.y = y } },
    VerticalOrigin: { BOTTOM: 1, CENTER: 0 }, HeightReference: { CLAMP_TO_GROUND: 1 },
    Color: { fromCssColorString: color => color, WHITE: '#fff' }, PinBuilder: class { fromColor(color) { return color } },
  }
  const picked = []
  const off = subscribeNearbyPick(viewer, id => picked.push(id))
  showNearbyMarkers(viewer, Cesium, [{ id: 'amap:1', name: '齐力化学', lon: 112.28, lat: 30.01, group: 'industrial' }],
    { area: { center: [112.28, 30.01], radius: 1000 }, fit: false })
  assert.ok(layer.has('digital-earth-nearby-scope'))
  assert.equal(pickNearbyMarker(viewer, { x: 10, y: 10 }), true)
  assert.deepEqual(picked, ['amap:1'])
  assert.equal(layer.get('digital-earth-nearby:amap:1').billboard.scale, 1.45)
  assert.equal(layer.get('digital-earth-nearby:amap:1').label.show, true)
  off()
  showNearbyMarkers(viewer, Cesium, [], { area: null })
  assert.equal(layer.has('digital-earth-nearby-scope'), false)
})

test('river-corridor helpers compute objective river distance, corridor ring, and neutral spatial brief without risk labels', () => {
  const river = [[112.2842, 30.0130], [112.2845, 30.0110], [112.2846, 30.0098]]
  const chem = { id: 'a1', name: '湖北齐力化学有限公司', group: 'industrial', category: '化工', meters: 770, bearing: 321, lon: 112.279, lat: 30.015, detail: '青吉工业园', source: 'amap' }
  const office = { id: 'a2', name: '某商贸有限公司', group: 'company', meters: 200, bearing: 90, lon: 112.286, lat: 30.011, source: 'amap' }

  const riverDist = distanceToRiverMeters([112.2855, 30.0110], river)
  assert.ok(riverDist > 60 && riverDist < 130)

  const corridor = buildRiverCorridorRing(river, 800, 1200)
  assert.equal(corridor.length, 4)

  const brief = buildNearbySpatialBrief({
    title: '丹水河（民生四路河段）', center: [112.28446, 30.01097],
    areaLabel: '3 km', rows: [chem, office], starredIds: new Set(['a1']),
    elevations: new Map([['a1', 3.6]]), riverLine: river,
    compassOf: () => '西北', groupLabelOf: g => g, en: false,
  })
  assert.match(brief, /★\[待核查\] \[化工\] 湖北齐力化学有限公司/)
  assert.match(brief, /高程差 \+3\.6 m/)
  assert.match(brief, /请勿据此推定任何具体企业存在排污问题/)
  assert.doesNotMatch(brief, /高关注|含铬|嫌疑/)
})

test('Amap POI detail requests business fields and builds neutral entity public-info lookup briefs', () => {
  const entry = { id: 'amap', type: 'amap', url: 'https://restapi.amap.com/v3/place/text' }
  const { url, parse } = scopedAmapRequest(entry, '', { mode: 'poi', poiId: 'B0FFTEST1' }, 'k-test', 1)
  assert.equal(url.pathname, '/v5/place/detail')
  assert.equal(url.searchParams.get('id'), 'B0FFTEST1')
  assert.equal(url.searchParams.get('show_fields'), 'business')
  const parsed = parse({
    status: '1',
    pois: [{
      id: 'B0FFTEST1',
      name: '湖北三科灯具制造有限公司',
      type: '公司企业;工厂;工厂',
      pname: '湖北省', cityname: '荆州市', adname: '公安县', address: '青吉工业园民生四路',
      location: '112.281,30.012',
      business: { tel: '0716-5123456', business_area: '青吉工业园', opentime_today: '08:00-17:30', tag: '照明制造' },
    }],
  })
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].tel, '0716-5123456')
  assert.equal(parsed[0].businessArea, '青吉工业园')
  assert.equal(parsed[0].openHours, '08:00-17:30')
  assert.equal(parsed[0].tags, '照明制造')

  const lookup = buildEntityLookupBrief({
    item: {
      id: 'amap:B0FFTEST1', name: '湖北三科灯具制造有限公司', group: 'industrial',
      category: '制造工厂', meters: 420, bearing: 270, lon: 112.281, lat: 30.012,
      sourceUrl: 'https://ditu.amap.com/place/B0FFTEST1',
    },
    detail: parsed[0],
    refTitle: '丹水河（民生四路河段）',
    riverMeters: 210,
    deltaH: 1.8,
    compass: '正西',
    groupLabel: '工业与仓储',
    en: false,
  })
  assert.match(lookup, /湖北三科灯具制造有限公司/)
  assert.match(lookup, /青吉工业园/)
  assert.match(lookup, /0716-5123456/)
  assert.match(lookup, /距河 210 m/)
  assert.match(lookup, /联网检索该实体的公开资料/)
  assert.doesNotMatch(lookup, /高关注|嫌疑|含铬/)
})
