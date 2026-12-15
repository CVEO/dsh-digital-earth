import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { imageSources, registerImage } from '../src/client/scene/image-sources.js'

class GeographicTilingScheme {
  positionToTileXY({x,y},z) {return {x:Math.floor((180+x)*2**z/180),y:Math.floor((90-y)*2**z/180)}}
  tileXYToNativeRectangle(i,j,z) {
    const step=180/2**z, west=i*step-180, north=90-j*step
    return {west,north,east:west+step,south:north-step}
  }
}
const engine={ GeographicTilingScheme, Cartographic:{fromDegrees:(x,y)=>({x,y})}, Rectangle:{contains:()=>true} }
const bbox={west:0,east:112.5,north:45,south:-67.5}
const rect={left:240,top:200,width:48,height:80}

function fixture(t,allowed=true) {
  const calls=[],draws=[]
  let closed=0
  globalThis.document={createElement:()=>({
    getContext:()=>({drawImage:(_,x,y)=>draws.push([x,y]),getImageData:()=>({data:[0,0,0,255]})}),
    toDataURL:()=>'data:image/png;base64,xx',
  })}
  t.after(()=>{delete globalThis.document})
  const provider={tilingScheme:new GeographicTilingScheme(),tileWidth:256,tileHeight:256,maximumLevel:4,
    requestImage(i,j,z){ calls.push([i,j,z]);return {width:256,height:256,close(){closed++}} }}
  const layer={alpha:1,imageryProvider:provider}
  const source={type:'xyz',id:'test-source',url:'https://example.test/private',coordinateReference:'WGS84',usage:{analysis:allowed}}
  registerImage(layer,source,'base')
  const map=imageSources(()=>({imageryLayers:{length:1,get:()=>layer}}),()=>engine)
  const open=()=>map.openImageSource(map.listImageSources()[0].ref,{purpose:'analysis'})
  return {open,layer,calls,draws,source,provider,closed:()=>closed}
}

test('native plan and aligned pixel subwindows keep the selected zoom above 2048',async t=>{
  const {open,calls,draws,closed}=fixture(t)
  const input=open(),grid=input.planGrid({bbox})
  assert.deepEqual([grid.width,grid.height,grid.level],[2560,2560,4])
  assert.equal(calls.length,0)
  const frame=await grid.readPixels(rect)
  assert.deepEqual(calls,[[16,4,4],[17,4,4],[16,5,4],[17,5,4]])
  assert.deepEqual(draws,[[-240,-200],[16,-200],[-240,56],[16,56]])
  assert.equal(closed(),4)
  assert.deepEqual(frame.lonLat(28,40),grid.lonLat(268,240))
  assert.equal((await input.readWindow({bbox})).level,3)
  assert.throws(()=>input.planGrid({bbox,level:5}),/invalid_level/)
  await assert.rejects(input.readWindow({bbox,level:4}),/zoom/)
  for(const left of [-1,.5,2560])await assert.rejects(grid.readPixels({...rect,left}),/zoom/)
  input.close()
  await assert.rejects(grid.readPixels(rect),/source_changed/)
})

test('a replaced source invalidates an in-flight tile, closes resources and changes revision',async t=>{
  const {open,layer,source,provider,closed}=fixture(t)
  const grid=open().planGrid({bbox})
  const before=await grid.fingerprint()
  const request=provider.requestImage
  provider.requestImage=(...args)=>{
    registerImage(layer,{...source,url:'other'},'base')
    return request(...args)
  }
  await assert.rejects(grid.readPixels(rect),/source_changed/)
  assert.equal(closed(),1)
  assert.notEqual(await open().planGrid({bbox}).fingerprint(),before)
  assert.ok(!JSON.stringify(grid).includes('private'))
})

test('a denied source cannot be planned',t=>{
  assert.throws(fixture(t,false).open,/restricted_source/)
})

test('partial provider extent marks the affected window only, before requesting tiles',async t=>{
  const {layer,calls}=fixture(t)
  const C={...engine,Rectangle:{contains:(_,point)=>point.x<=60}}
  const map=imageSources(()=>({imageryLayers:{length:1,get:()=>layer}}),()=>C)
  const source=map.openImageSource(map.listImageSources()[0].ref,{purpose:'analysis'})
  const grid=source.planGrid({bbox})
  await assert.rejects(grid.readPixels({...rect,left:2400}),/no_coverage/)
  assert.equal(calls.length,0)
  assert.equal((await grid.readPixels(rect)).level,4)
})

test('coverage gaps and per-read cancellation never produce blank success frames',async t=>{
  const {open,provider,closed}=fixture(t)
  const grid=open().planGrid({bbox})
  provider.tileDiscardPolicy={isReady:()=>true,shouldDiscardImage:()=>true}
  await assert.rejects(grid.readPixels(rect),/no_coverage/)
  assert.equal(closed(),1)
  await assert.rejects(grid.readPixels(rect,{signal:AbortSignal.abort()}),{name:'AbortError'})
})

test('Cesium Web Mercator pixel grid round-trips neighboring subwindows at high zoom',async t=>{
  const C=createRequire(import.meta.url)('../vendor/cesium/index.cjs')
  const {layer,provider}=fixture(t)
  provider.tilingScheme=new C.WebMercatorTilingScheme()
  provider.maximumLevel=20
  provider.rectangle=provider.tilingScheme.rectangle
  const map=imageSources(()=>({imageryLayers:{length:1,get:()=>layer}}),()=>C)
  const source=map.openImageSource(map.listImageSources()[0].ref,{purpose:'analysis'})
  const grid=source.planGrid({bbox:{west:114,east:114.01,south:30,north:30.01},level:19})
  assert.ok(grid.width>2048 && grid.height>2048)
  const a=await grid.readPixels({left:0,top:0,width:864,height:864})
  const b=await grid.readPixels({left:672,top:672,width:960,height:960})
  assert.deepEqual(a.lonLat(768,768),b.lonLat(96,96))
  const [lon,lat]=b.lonLat(96,96)
  const native=provider.tilingScheme.projection.project(C.Cartographic.fromDegrees(lon,lat))
  const half=Math.PI*C.Ellipsoid.WGS84.maximumRadius
  const scale=256*2**19/(2*half)
  assert.ok(Math.abs((native.x+half)*scale-grid.x-768)<1e-5)
  assert.ok(Math.abs((half-native.y)*scale-grid.y-768)<1e-5)
})

test('optional boundary context preserves origin and scale and respects provider limits',t=>{
  const {open,provider}=fixture(t)
  const source=open()
  const area={...bbox,south:0}
  const base=source.planGrid({bbox:area})
  const padded=source.planGrid({bbox:area,padding:96})
  assert.equal(padded.width,base.width+192)
  assert.equal(padded.height,base.height+192)
  assert.deepEqual(padded.lonLat(96,96),base.lonLat(0,0))
  assert.throws(()=>source.planGrid({bbox:area,padding:900}),/invalid_window/)
  const original=engine.Rectangle.contains
  t.after(()=>{engine.Rectangle.contains=original})
  engine.Rectangle.contains=(_,p)=>p.x>=0
  assert.equal(source.planGrid({bbox:area,padding:96}).width,base.width)
})

test('a missing grant and undeclared grid require explicit confirmation for this raster only',t=>{
  const {layer,source,provider,calls}=fixture(t)
  const map=imageSources(()=>({imageryLayers:{length:1,get:()=>layer}}),()=>engine)
  for(const type of ['xyz','wmts']){
    const preset={...source,type,coordinateReference:undefined,usage:undefined}
    registerImage(layer,preset,'base')
    const [{ref,unconfigured,confirmGrid}]=map.listImageSources()
    assert.ok(unconfigured&&confirmGrid)
    assert.throws(()=>map.openImageSource(ref,{purpose:'analysis'}),/restricted_source/)
    assert.throws(()=>map.enableRaster(ref,{analysis:true}),/restricted_source/)
    assert.equal(map.enableRaster(ref,{analysis:true,geographic:true}),ref)
    assert.equal(map.openImageSource(ref,{purpose:'analysis'}).planGrid({bbox}).level,provider.maximumLevel)
    assert.equal(preset.usage,undefined)
    registerImage(layer,preset,'base')
    assert.throws(()=>map.openImageSource(ref,{purpose:'analysis'}),/source_changed/)
    assert.ok(map.listImageSources()[0].reason)
  }
  for(const patch of [{usage:{analysis:false}},{coordinateReference:'GCJ02'},{type:'offline'}]){
    registerImage(layer,{...source,usage:undefined,...patch},'base')
    assert.throws(()=>map.enableRaster(map.listImageSources()[0].ref,{analysis:true,geographic:true}),/restricted_source/)
  }
  assert.equal(calls.length,0)
})

test('busy providers preserve the retryable error for the probe and parallel reads',async t=>{
  const {open,provider,closed,calls}=fixture(t)
  const request=provider.requestImage
  const grid=open().planGrid({bbox})
  for(const index of [0,1]){
    let n=0
    provider.requestImage=(...args)=>n++===index?undefined:request(...args)
    await assert.rejects(grid.readPixels({left:0,top:0,width:1024,height:1024}),/tile_busy/)
    assert.equal(closed(),calls.length)
  }
})

test('window reads bound tile concurrency, drain in-flight reads and close every bitmap',async t=>{
  const {open,provider,closed,calls}=fixture(t)
  const request=provider.requestImage
  let peak=0,active=0
  provider.requestImage=async(...args)=>{
    peak=Math.max(peak,++active)
    await new Promise(resolve=>setTimeout(resolve,2))
    active--
    return request(...args)
  }
  const grid=open().planGrid({bbox})
  await grid.readPixels({left:0,top:0,width:1024,height:1024})
  assert.equal(peak,4)
  assert.equal(calls.length,16)
  assert.equal(closed(),16)
  provider.tileDiscardPolicy={isReady:()=>true,shouldDiscardImage:()=>calls.length===18}
  await assert.rejects(grid.readPixels({left:0,top:0,width:1024,height:1024}),/no_coverage/)
  assert.equal(active,0)
  assert.equal(closed(),calls.length)
  assert.ok(calls.length<=21)
})
