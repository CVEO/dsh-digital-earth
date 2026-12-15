import {createRequire} from 'node:module'
import {delimiter} from 'node:path'
import fs from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {meshImages} from '../src/client/scene/mesh-images.js'
import {imageSources} from '../src/client/scene/image-sources.js'

test('3D Tiles uses the same per-layer grants for local, hosted and global sources',async()=>{
  const layers=['http://localhost/tileset.json','https://tile.googleapis.com/v1/3dtiles/root.json','https://example.test/root.json']
    .map((url,id)=>({id,url,tileset:{show:true}}))
  const meshes=meshImages(()=>null,()=>({}),()=>layers,()=>[])
  const map=imageSources(()=>null,()=>({}),meshes)
  for(const {ref,reason} of map.listImageSources()){
    assert.equal(reason,'approval_required')
    await assert.rejects(map.enableMesh(ref,-1))
    await map.enableMesh(ref,.25)
    const source=map.openImageSource(ref,{purpose:'analysis'})
    const bbox={west:114,east:114.001,south:30,north:30.001}
    const fine=source.planGrid({bbox}),overview=source.planGrid({bbox,level:19})
    assert.equal(Math.ceil(fine.width/2),overview.width)
    assert.deepEqual(fine.lonLat(20,20),overview.lonLat(10,10))
    source.close()
    assert.throws(source.check,/source_changed/)
  }
  layers[0].source={usage:{analysis:false}}
  assert.throws(()=>map.openImageSource('mesh/0',{purpose:'analysis'}),/restricted_source/)
  layers[1].visible=false
  layers[2].kind='3dgs'
  assert.equal(map.listImageSources().length,1)
})


const paths=process.env.EARTH_UI_MODULES?.split(delimiter)
test('Chromium: isolated Cesium mesh windows preserve color, resolution and coverage',{
  skip:paths?false:'Requires EARTH_UI_MODULES and Chromium'
},async t=>{
  const require=createRequire(import.meta.url)
  const {chromium}=require(require.resolve('playwright-core',{paths}))
  const b=await chromium.launch({args:['--enable-unsafe-swiftshader']})
  t.after(()=>b.close())
  const p=await b.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  const vertices=new Float32Array([-100,0,100,100,0,100,-100,0,-100,100,0,-100])
  const model={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0},mode:5,material:0}]}],materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[1,0,0,1]},emissiveFactor:[1,0,0]}],buffers:[{byteLength:48,uri:'data:application/octet-stream;base64,'+Buffer.from(vertices.buffer).toString('base64')}],bufferViews:[{buffer:0,byteLength:48}],accessors:[{bufferView:0,componentType:5126,count:4,type:'VEC3',min:[-100,0,-100],max:[100,0,100]}]}
  await p.route('**/*',r=>{
   const u=new URL(r.request().url()).pathname.slice(1)
   if(u==='tileset.json')return r.fulfill({json:{asset:{version:'1.1'},geometricError:10,root:{boundingVolume:{sphere:[0,0,0,150]},transform:[0,1,0,0,0,0,1,0,1,0,0,0,6378137,0,0,1],geometricError:0,refine:'REPLACE',content:{uri:'model.gltf'}}}})
   if(u==='model.gltf')return r.fulfill({contentType:'model/gltf+json',body:JSON.stringify(model)})
   if(!u)return r.fulfill({contentType:'text/html',body:'<html><body></body></html>'})
   if(/^(vendor\/cesium|src\/client)\//.test(u)&&fs.existsSync(u))return r.fulfill({path:u})
   return r.abort()
  })
  await p.goto('http://localhost/')
  await p.addScriptTag({url:'/vendor/cesium/Cesium.js'})
  const pixels=await p.evaluate(async()=>{
   const {meshImages}=await import('/src/client/scene/mesh-images.js')
   const url='http://localhost/tileset.json'
   const layers=[{id:1,url,tileset:{modelMatrix:Cesium.Matrix4.IDENTITY}}]
   const m=meshImages(()=>null,()=>Cesium,()=>layers,()=>[{id:'test',url,revision:'1',resolution:1}])
   const source=m.open(m.list()[0])
   try{
   const bbox={west:-.0003,east:.0003,south:-.0003,north:.0003}
   const log=[]
   for(const level of [19,20]){
   const f=await source.readWindow({bbox,level})
   const img=new Image();img.src=f.image;await img.decode()
   const ctx=document.createElement('canvas').getContext('2d');ctx.drawImage(img,0,0)
   log.push([f.width,f.height,...ctx.getImageData(10,10,1,1).data])
   }
   try{await source.readWindow({bbox:{...bbox,west:.01,east:.0105}});throw Error('blank accepted')}catch(e){if(e.message!=='no_coverage')throw e}
   return log
   }finally{source.close()}
  })
  assert.deepEqual(pixels,[[34,34,255,0,0,255],[67,67,255,0,0,255]])
  assert.deepEqual(errors,[])
})
