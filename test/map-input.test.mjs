import test from 'node:test'
import assert from 'node:assert/strict'
import {collectInput,routeMapInput} from '../src/client/scene/map-input.js'
import {registerImage,imageSources} from '../src/client/scene/image-sources.js'

test('one continuous tool owns canvas clicks and retires without changing any other viewer',()=>{
  const canvas={style:{cursor:'grab'}}
  const viewer={scene:{canvas,globe:{pick:p=>p}},camera:{getPickRay:p=>p}}
  const engine={Cartographic:{fromCartesian:p=>p}}
  const point={longitude:Math.PI/2,latitude:0}
  const hits=[]
  const release=collectInput(viewer,engine,{point:(...args)=>hits.push(args)})
  assert.equal(canvas.style.cursor,'crosshair')
  assert.throws(()=>collectInput(viewer,engine,{}),/busy/)
  assert.equal(routeMapInput({},'point',point),false)
  assert.equal(routeMapInput(viewer,'point',point),true)
  assert.equal(routeMapInput(viewer,'point',point,true),true)
  assert.deepEqual(hits,[[[90,0],false],[[90,0],true]])
  release()
  assert.equal(canvas.style.cursor,'grab')
  assert.equal(routeMapInput(viewer,'point',point),false)
  const again=collectInput(viewer,engine,{point(){}})
  release()
  assert.equal(routeMapInput(viewer,'point',point),true)
  again()
})

test('temporary comparison needs the exact live pair and preserves independent swipe changes',()=>{
  const layers=['left','right'].map((id,i)=>{
    const layer={alpha:1,splitDirection:i?1:-1}
    registerImage(layer,{type:'xyz',id:'survey',period:{id,time:String(2020+i)}},'history')
    return layer
  })
  const scene={splitPosition:.4}
  const map=imageSources(()=>({scene,imageryLayers:{get:i=>layers[i],length:2}}))
  const [b,a]=map.listImageSources()
  const restore=map.peekSource(a,b)
  assert.equal(scene.splitPosition,0)
  restore()
  assert.equal(scene.splitPosition,.4)
  const close=map.peekSource(b,a)
  assert.equal(scene.splitPosition,1)
  scene.splitPosition=.8
  close()
  assert.equal(scene.splitPosition,.8)
  assert.throws(()=>map.peekSource(a,{...b,capturedAt:'2019'}),/source_changed/)
  layers[0].show=false
  assert.throws(()=>map.peekSource(a,b),/source_changed/)
  assert.equal(scene.splitPosition,.8)
})
