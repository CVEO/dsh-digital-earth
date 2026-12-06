import assert from 'node:assert/strict'
import test from 'node:test'
import { resolvePointContext, boundingRing, identifyType, geometryReading } from '../src/client/scene/identify-place.js'
import { createReverseGeocoder } from '../src/host/reverse-geocode.js'
import { buildBuildingFeatureCollection } from '../src/client/scene/building-export.js'

const ring=[[114,30],[114.001,30],[114.001,30.001],[114,30.001],[114,30]]
test('point templates preserve building identity inside a park and export accepted AI geometry',()=>{
  assert.equal(identifyType({objectType:'building'},{category:'park'}),'building')
  for(const [category,type] of [['park','park'],['river','water'],['bridge','road'],['shop','poi']])
    assert.equal(identifyType(null,{category}),type)
  assert.equal(boundingRing(ring).length,5)
  const card={point:{lon:114,lat:30},footprintRing:ring,footprintSource:'ai'}
  assert.ok(geometryReading(card).value>1000)
  const feature=buildBuildingFeatureCollection({card}).geojson.features[0]
  assert.equal(feature.properties.footprint_source,'ai')
  assert.equal(feature.geometry.type,'Polygon')
})
test('point query preferences independently control external requests',async()=>{
  const hosts=[]
  const reverse=createReverseGeocoder({store:{get:async()=>({providers:[{id:'a',type:'amap',enabled:true,url:'https://restapi.amap.com',proxy:'direct'}]})},
    keyOf:()=> 'fixture',fetchImpl:async url=>{hosts.push(new URL(url).hostname);return Response.json({elements:[],status:'1',regeocode:{}})}})
  const query=(names,footprints)=>reverse.lookup({lon:114,lat:30,names,footprints},undefined,()=>0)
  await query(false,false);assert.deepEqual(hosts,[])
  await query(false,true);assert.deepEqual(hosts,[])
  await query(true,false);assert.deepEqual(hosts,['restapi.amap.com'])
})

test('online building lookup uses only the configured read-only endpoint',async()=>{
  const seen=[]
  const reverse=createReverseGeocoder({store:{get:async()=>({providers:[]})}, footprintEndpoint:'https://buildings.example.org/osm/map',
    fetchImpl:async url=>{seen.push(url);return Response.json({elements:[]})}})
  await reverse.lookup({lon:114,lat:30,names:false,footprints:true},undefined,()=>0)
  assert.equal(seen.length,1)
  assert.equal(seen[0].origin,'https://buildings.example.org')
  assert.equal(seen[0].searchParams.get('bbox').split(',').length,4)
})

test('untagged mesh gets a model outline while place lookup is pending, even on address failure',async()=>{
  let failLookup, ringDrawn
  const drew = new Promise(resolve => {ringDrawn=resolve})
  const card={point:{lon:114,lat:22},identity:{kind:'tileset'}}
  const statuses=[]
  const pending=resolvePointContext({card,signal:new AbortController().signal,names:true,footprints:true,
    controller:{reverseGeocodeAt:({names})=>names?new Promise((_,reject)=>{failLookup=reject}):null,
      modelOutline:async()=>ring,applyFootprintAt:async({footprintRing})=>({footprintRing})},
    onPlace:(_place,status)=>statuses.push(status),onOutline:info=>ringDrawn(info)})
  assert.equal((await drew).footprintSource,'model_estimate')
  failLookup(new Error('offline'))
  assert.equal((await pending).outlined,true)
  assert.deepEqual(statuses,['failedPlace'])
})
test('legacy fallback flag cannot contact disabled public providers',async()=>{
  const service=createReverseGeocoder({store:{get:async()=>({providers:[]})},fetchImpl:async(url)=>{
    assert.equal(url.pathname,'/reverse')
    assert.equal(url.searchParams.get('lon'),'114.156542')
    return Response.json({features:[{properties:{street:'Cheung Sha Wan Road',district:'Sham Shui Po'}}]})
  }})
  const request={lon:114.156542,lat:22.336012,names:true,footprints:false}
  await assert.rejects(service.lookup(request,undefined,()=>0),{code:'no_reverse_provider'})
  await assert.rejects(service.lookup({...request,publicFallback:true},undefined,()=>0),{code:'no_reverse_provider'})
})

test('AMap overseas quota falls through to Photon and an empty reply is distinct from missing credentials',async()=>{
  const amap={id:'amap',type:'amap',url:'https://restapi.amap.com',enabled:true}
  const request={lon:114.156542,lat:22.336012,names:true,footprints:false}
  let features=[]
  const photon={id:'private',type:'photon',url:'https://places.example.com/api/',enabled:true}
  function service(enabled=[]){return createReverseGeocoder({store:{get:async()=>({providers:[amap,...enabled]})},keyOf:()=> 'fixture',
    fetchImpl:async url=>Response.json(url.hostname==='restapi.amap.com'
      ? {status:'0',infocode:'10045',info:'USER_ABROAD_DAILY_QUERY_OVER_LIMIT'} : {features})})}
  await assert.rejects(service().lookup(request,undefined,()=>0),{code:'rate',status:429})
  const lookup=()=>service([photon]).lookup(request,undefined,()=>0)
  assert.equal((await lookup()).place,null)
  features=[{properties:{name:'Un Hei House'}}]
  assert.equal((await lookup()).place.name,'Un Hei House')
})
