import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as Cesium from '../vendor/cesium/index.js'

register('./helpers/react-stub-loader.mjs', import.meta.url)
const { measureResultOf } = await import('../src/client/scene/measure-commit.js')
const { moveAnnotationVertex, translateAnnotation, deleteAnnotationVertex } = await import('../src/client/scene/annotation-model.js')
const { normalizeMeasureRequest } = await import('../src/host/tools/measure.js')

test('vertical building facade and concave roof preserve three-dimensional face area', () => {
  const frame = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(114, 30, 28))
  const toWorld = ([x,y,z]) => Cesium.Matrix4.multiplyByPoint(frame, new Cesium.Cartesian3(x,y,z), new Cesium.Cartesian3())
  const facade = [[0,0,0],[10,0,0],[10,0,20],[0,0,20]].map(toWorld)
  assert.equal(measureResultOf(Cesium, 'area', facade, 'face').area_m2, 200)
  assert.equal(measureResultOf(Cesium, 'area', facade, 'horizontal').area_m2, 0)
  const roof = [[0,0],[10,0],[10,5],[5,5],[5,10],[0,10]].map(([x,y]) => toWorld([x,y,x]))
  assert.equal(measureResultOf(Cesium, 'area', roof, 'face').area_m2, Math.round(75 * Math.SQRT2 * 10) / 10)
  assert.equal(measureResultOf(Cesium, 'distance', [facade[0], facade[3]], 'spatial').distance_m, 20)
})

test('ellipsoid area crosses the antimeridian and ignores picked elevation', () => {
  const make = z => [[179,0],[-179,0],[-179,1],[179,1]].map(([lon,lat]) => Cesium.Cartesian3.fromDegrees(lon,lat,z))
  const a = measureResultOf(Cesium, 'area', make(0), 'ellipsoid')
  assert.ok(a.area_m2 > 2.4e10 && a.area_m2 < 2.5e10)
  assert.equal(measureResultOf(Cesium, 'area', make(700), 'ellipsoid').area_m2, a.area_m2)
  assert.throws(() => normalizeMeasureRequest({mode:'area', points:[[0,0],[1,0],[1,1]], basis:'spatial'}))
})

test('annotation edits retain elevations at moved, translated and closing vertices', () => {
  const feature = {type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[[[0,0,2],[1,0,3],[1,1,4],[0,1,5],[0,0,2]]]}}
  const moved = moveAnnotationVertex(feature,0,0,0,0,50).feature
  assert.deepEqual(moved.geometry.coordinates[0].at(-1), [0,0,50])
  const removed = deleteAnnotationVertex(moved,0,0).feature
  assert.deepEqual(removed.geometry.coordinates[0].at(-1), [1,0,3])
  const translated = translateAnnotation(removed,1,2).feature
  assert.deepEqual(translated.geometry.coordinates[0][0], [2,2,3])
})

test('Agent, native preview and historical replay share geometry and retain original readouts', async () => {
  const { createVectorRenderer } = await import('../src/client/scene/vector-renderer.js')
  const state = { measure: [], measureCommands: [], measuredCount: 0, entityGroups: new Map() }
  const entities = new Cesium.EntityCollection()
  const renderer = createVectorRenderer({ getState: () => state, getVector: () => ({ add: spec => entities.add(spec) }), t: key => key, markSceneDirty() {}, syncOverlayCount() {} })
  const viewer = { scene: { globe: { getHeight: () => undefined } } }
  const points = [[114,30,10],[114.001,30,90],[114.001,30.001,60]]
  for (const basis of ['horizontal','ellipsoid','face']) {
    const normal = measureResultOf(Cesium,'area',points.map(p => Cesium.Cartesian3.fromDegrees(...p)),basis)
    assert.deepEqual(renderer.measureAgentOverlay(Cesium,viewer,{mode:'area',points,basis}),normal)
    assert.deepEqual(state.measureCommands.at(-1).points, points)
  }
  assert.throws(() => renderer.measureAgentOverlay(Cesium,viewer,{mode:'height',points:[[114,30],[114,30,20]]}),/noHeight/)
  const historical = {mode:'area',points:3,drawn:true,area_m2:124,perimeter_m:48}
  const restored = renderer.measureAgentOverlay(Cesium,viewer,{mode:'area',points,result:historical})
  assert.equal(restored.area_m2,124)
  assert.equal(restored.basis,'legacy')
})

test('fixed and terrain-relative bridge vertices render independently of source XYZ', async () => {
  const { createVectorRenderer } = await import('../src/client/scene/vector-renderer.js')
  const state = { draw:[],drawnFeatures:0,drawCommands:[],entityGroups:new Map() }
  const entities = new Cesium.EntityCollection()
  const renderer = createVectorRenderer({ getState: () => state, getVector: () => ({add:spec => entities.add(spec)}),t:key=>key,markSceneDirty(){},syncOverlayCount(){} })
  let terrain = 120
  const viewer = {scene:{globe:{getHeight:()=>terrain}}}
  const coordinates = [[114,30,177],[114.001,30,175]]
  const draw = mode => renderer.drawAgentOverlay(Cesium,viewer,{type:'Feature',properties:{height_mode:mode,terrain_offset_m:3},geometry:{type:'LineString',coordinates}},'accent','','user')
  draw('absolute')
  const height = entity => Math.round(Cesium.Cartographic.fromCartesian(entity.polyline.positions.getValue()[0]).height)
  assert.equal(height(state.draw[0]),177)
  draw('terrain_offset')
  assert.equal(height(state.draw[1]),123)
  terrain=140
  assert.equal(height(state.draw[1]),143)
  assert.equal(height(state.draw[0]),177)
  assert.deepEqual(state.drawCommands[1].geojson.features[0].geometry.coordinates,coordinates)
})

test('imported XYZ lines retain absolute heights; existing modes and mixed dimensions are preserved', async () => {
  const { normalizeVectorGeoJSON } = await import('../src/client/scene/vector-import.js')
  const parse = (coordinates, properties = {}) => normalizeVectorGeoJSON(JSON.stringify({
    type: 'Feature', geometry: { type: 'LineString', coordinates }, properties,
  })).geojson.features[0]
  const bridge = [[114,30,177],[114.001,30,175]]
  assert.equal(parse(bridge).properties.height_mode, 'absolute')
  assert.equal(parse(bridge, { height_mode: 'terrain' }).properties.height_mode, 'terrain')
  assert.equal(parse([bridge[0], [114.001,30]]).properties.height_mode, undefined)
})

test('Agent and replay anchor an antimeridian area label on its own site', async () => {
  const { createVectorRenderer } = await import('../src/client/scene/vector-renderer.js')
  const state = { measure: [], measureCommands: [], measuredCount: 0, entityGroups: new Map() }
  const entities = new Cesium.EntityCollection()
  const renderer = createVectorRenderer({ getState: () => state, getVector: () => ({ add: spec => entities.add(spec) }),
    t: key => key, markSceneDirty() {}, syncOverlayCount() {} })
  const command = { mode: 'area', basis: 'ellipsoid', points: [[179.9,0,10],[-179.9,0,10],[-179.9,1,10],[179.9,1,10]] }
  const viewer = { scene: { globe: {} } }
  const result = renderer.measureAgentOverlay(Cesium, viewer, command)
  renderer.measureAgentOverlay(Cesium, viewer, { ...command, result })
  for (const label of entities.values.filter(e => e.label)) {
    const lon = Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(label.position.getValue()).longitude)
    assert.ok(Math.abs(lon) > 179.9)
  }
  const { selectionLabel } = await import('../src/client/ui/selection-actions.js')
  assert.equal(selectionLabel({ kind: 'point', area_m2: 0, lon: 179.9, lat: 1 }, s => s), '179.90000°, 1.00000°')
})
