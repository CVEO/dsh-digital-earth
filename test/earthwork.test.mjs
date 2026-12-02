import test from 'node:test'
import assert from 'node:assert/strict'
import C from '../vendor/cesium/index.cjs'
import { terrainMesh, integrateTerrain, analyzeEarthwork } from '../src/client/analysis/earthwork.js'
import { register } from 'node:module'
register('./helpers/react-stub-loader.mjs', import.meta.url)
const { createAnalysisEngine } = await import('../src/client/analysis/engine.js')
import { earthworkZones } from '../src/client/analysis/earthwork-preview.js'
import { earthworkSites } from '../src/client/scene/agent-overlays.js'
import { normalizeAnalyzeRequest } from '../src/host/tools/analyze.js'

const square = [[0,0],[0.001,0],[0.001,0.001],[0,0.001]]
const mesh = { points: [{x:0,y:0},{x:2,y:0},{x:0,y:2},{x:2,y:2}], faces:[[0,1,2],[1,3,2]] }
const near = (actual, expected) => assert.ok(Math.abs(actual-expected)<1e-7, `${actual} ≠ ${expected}`)

test('horizontal, sloped and crossed design planes integrate signed volumes independently', () => {
  const field = { points: mesh.points.map(p => ({ x: 50*p.x, y: 50*p.y })), faces: mesh.faces }
  const benchmark = integrateTerrain(field,[102,102,102,102],100)
  near(benchmark.cut_m3,20000); near(benchmark.fill_m3,0)
  const flat = integrateTerrain(mesh,[4,4,4,4],1)
  near(flat.cut_m3,12); near(flat.fill_m3,0); near(flat.terrain_surface_m2,4)
  const slope = integrateTerrain(mesh,[0,2,0,2],1)
  near(slope.cut_m3,1); near(slope.fill_m3,1); near(slope.net_cut_m3,0)
  near(slope.terrain_surface_m2,4*Math.sqrt(2))
  const partial = integrateTerrain(mesh,[1,1,1,undefined],3)
  near(partial.coverage_ratio,0.5); near(partial.fill_m3,4); near(partial.missing_m2,2)
  assert.throws(() => integrateTerrain(mesh,[null,null,null,null],0),/no_height_data/)
})

test('real Cesium projection and triangulation preserve concavities, ring orientation and date-line sites', () => {
  const concave = [[0,0],[0.002,0],[0.002,0.001],[0.001,0.001],[0.001,0.002],[0,0.002]]
  function area(ring) {
    const grid = terrainMesh(C,ring)
    assert.ok(grid.cartos.length <= 800 && grid.faces.length > 4)
    return integrateTerrain(grid,grid.points.map(() => 8)).terrain_surface_m2
  }
  assert.ok(Math.abs(area(concave)/area(square)-3) < 1e-6)
  near(area([...concave].reverse()),area([...concave, concave[0]]))
  assert.ok(area([[179.999,0],[-179.999,0],[-179.999,0.001]])>10000)
  assert.throws(() => area([square[0],square[2],square[3],square[1]]),/invalid_polygon/)
  assert.throws(() => area([[0,0],[0,1],[1,1]]),/site_too_large/)
})

test('a polygon with holes excludes their interiors in both sampling and coverage', () => {
  const hole = [[0.00025,0.00025],[0.00075,0.00025],[0.00075,0.00075],[0.00025,0.00075]]
  const grid = terrainMesh(C,square,[hole])
  const terrain = integrateTerrain(grid,grid.points.map(()=>10),8)
  const bbox = terrainMesh(C,square)
  const outer = integrateTerrain(bbox,bbox.points.map(()=>10),8)
  assert.ok(Math.abs(terrain.footprint_m2 / outer.footprint_m2 - 0.75) < 1e-8)
  near(terrain.cut_m3,terrain.footprint_m2*2)
  assert.equal(terrain.coverage_ratio,1)
  for (const face of grid.faces) {
    const [lon,lat] = ['longitude','latitude'].map(k=>C.Math.toDegrees(face.reduce((sum,id)=>sum+grid.cartos[id][k],0)/3))
    assert.ok(lon<=0.00025 || lon>=0.00075 || lat<=0.00025 || lat>=0.00075)
  }
  const missing = grid.cartos.map(p => C.Math.toDegrees(p.longitude) > 0.0005 ? null : 10)
  const partial = integrateTerrain(grid, missing, 8)
  assert.ok(partial.coverage_ratio > 0 && partial.coverage_ratio < 1)
  near(partial.covered_m2+partial.missing_m2,terrain.footprint_m2)
  near(partial.cut_m3,partial.covered_m2*2)
  assert.throws(()=>terrainMesh(C,square,[hole,hole]),/invalid_polygon/)
  assert.throws(()=>terrainMesh(C,square,[[square[0],...hole.slice(1)]]),/invalid_polygon/)
  assert.throws(()=>terrainMesh(C,square,[hole.map(([x,y])=>[x+0.002,y])]),/invalid_polygon/)
})

test('zone preview splits crossing faces at the design elevation and marks missing data independently', () => {
  const areas = new Map()
  earthworkZones(mesh,[0,2,0,undefined],1,(zone,vs)=>{
    const area = Math.abs(vs.reduce((a,p,i)=>{ const q=vs[(i+1)%vs.length]; return a+p.x*q.y-q.x*p.y },0))/2
    areas.set(zone,(areas.get(zone)??0)+area)
  })
  near(areas.get('cut'),0.5); near(areas.get('fill'),1.5); near(areas.get('missing'),2)
})

test('agent request through engine commits a replayable result and clears its footprint', async () => {
  const entities = new C.EntityCollection()
  const viewer = { scene:{globe:{terrainProvider:{},getHeight:()=>12}}, entities }
  const hole = [[0.00025,0.00025,100],[0.00075,0.00025,100],[0.00075,0.00075,100],[0.00025,0.00075,100]]
  const state = { drawCommands: [{ geojson: { type: 'Feature', properties:{name:'Site A'}, geometry: {type:'Polygon',coordinates:[square,hole]} } }] }
  const sites = () => earthworkSites(state)
  const commandRef = { current:null }
  const engine = createAnalysisEngine({getCesium:()=>C,getViewer:()=>viewer,getTerrainSource:()=>({name:'Demo DTM'}),getEarthworkSites:sites,getLayers:()=>[],state:{current:{entities:[]}},
    commandRef,setAnalysis(){},markSceneDirty(){},t:k=>k})
  const request = normalizeAnalyzeRequest({action:'earthwork',polygon:square,design_height:10}).args
  const result = await engine.command(request)
  near(result.coverage_ratio,1); near(result.cut_m3,2*result.footprint_m2)
  assert.equal(result.terrain_name,'Demo DTM')
  assert.ok(result.warnings.includes('rendered_terrain_resolution'))
  assert.equal(entities.values.length,1)
  assert.deepEqual(commandRef.current.polygon,square)
  await assert.rejects(engine.command({...request,polygon:[square[0],square[1]]}),/invalid_polygon/)
  assert.equal(entities.values.length,1)
  engine.clear()
  assert.equal(entities.values.length,0)
  // A cleared pending estimate must never redraw a footprint after the user leaves.
  const pending = engine.command(request)
  engine.clear()
  await assert.rejects(pending,/cancelled/)
  assert.equal(entities.values.length,0)
  assert.equal(commandRef.current,null)
  const ref = sites()[0]
  const annotated = await engine.command(normalizeAnalyzeRequest({ action:'earthwork', annotation:ref.id, design_height:10 }).args)
  assert.ok(Math.abs(annotated.footprint_m2/result.footprint_m2-0.75)<1e-8)
  assert.equal(annotated.holes,1)
  assert.equal(entities.values.length,2)
  assert.deepEqual(commandRef.current.holes[0],hole.map(p=>p.slice(0,2)))
  assert.equal(commandRef.current.annotation,undefined)
  await assert.rejects(engine.command({action:'earthwork',annotation:'stale-id'}),/unknown_annotation/)
  assert.throws(()=>normalizeAnalyzeRequest({...request,annotation:ref.id}),/either annotation/)
  assert.throws(()=>normalizeAnalyzeRequest({...request,source:'tiles'}),/requires terrain/)
  await assert.rejects(analyzeEarthwork(C,{hasRealTerrain:()=>false},request),/no_height_data/)
})
