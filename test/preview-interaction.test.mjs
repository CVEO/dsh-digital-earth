import test from 'node:test'
import { register } from 'node:module'
import assert from 'node:assert/strict'
import { installCanvasInput } from '../src/client/scene/canvas-input.js'
import { createVectorPreview } from '../src/client/scene/vector-preview.js'
import { getSelectionTool } from '../src/client/scene/selection-tools.js'

function setup() {
  const actions = new Map()
  const Cesium = {
    ScreenSpaceEventType: { LEFT_DOWN:1, LEFT_UP:2, LEFT_CLICK:3, MOUSE_MOVE:4 },
    ScreenSpaceEventHandler: class {
      setInputAction(action,type) { actions.set(type,action) }
      destroy() {}
    },
    Color: { fromCssColorString: () => ({ withAlpha() {} }) },
    Cartesian3: { fromDegrees:(x,y)=>({x,y}) },
    SceneTransforms: { worldToWindowCoordinates:(_,point)=>point },
  }
  const entities = []
  const viewer = {
    scene: { canvas:{}, screenSpaceCameraController:{enableZoom:true}, pick:()=>({id:entities[0]}) },
    entities: { add(data) { entities.push(data);return data }, remove() {} },
  }
  return { viewer,Cesium,actions }
}

test('preview picks route only to their owner, while measurements and unloaded previews stay on the canvas path',()=>{
  const {viewer,Cesium,actions}=setup()
  const preview=createVectorPreview()
  const hits=[]
  let tool='identify'
  const handler=installCanvasInput({Cesium,viewer,getTool:()=>tool,onCanvasClick:()=>hits.push('canvas')})
  const stop=preview.onPick(viewer,id=>hits.push(id))
  preview.showAll(viewer,Cesium,[{id:'one',geometry:{type:'Point',coordinates:[3,3]}}])
  const click=()=>actions.get(3)({position:{x:3,y:3}})
  click()
  tool='measure'
  click()
  tool='identify'
  stop()
  click()
  assert.deepEqual(hits,['one','canvas','canvas'])
  preview.clear()
  handler.destroy()
})

test('marquee selects only intersecting previews without replacing the committed geographic area',()=>{
  const {viewer,Cesium,actions}=setup()
  const input=getSelectionTool(viewer,{getCesium:()=>Cesium})
  const area=input.selectAreaAround({lon:3,lat:4})
  const preview=createVectorPreview()
  preview.showAll(viewer,Cesium,[2,6,100].map(id=>({id,geometry:{type:'Point',coordinates:[id,id]}})))
  const boxes=[]
  const done=input.startMarquee(rect=>boxes.push(preview.inBox(Cesium,rect)))
  actions.get(1)({position:{x:10,y:10}})
  assert.equal(viewer.scene.screenSpaceCameraController.enableZoom,false)
  actions.get(2)({position:{x:0,y:0}})
  assert.deepEqual(boxes,[[2,6]])
  assert.equal(input.getSelection(),area)
  assert.equal(viewer.scene.screenSpaceCameraController.enableZoom,true)
  const cancel=input.startMarquee(rect=>boxes.push(rect))
  done()
  assert.equal(input.isActive(),true)
  cancel()
  assert.equal(input.getSelection(),area)
  assert.equal(boxes[1],null)
  input.dispose()
})

test('merged accepted features retain independent class colors on the saved layer',async()=>{
  register('./helpers/react-stub-loader.mjs', import.meta.url)
  const Cesium=await import('../vendor/cesium/index.js')
  const {createVectorRenderer}=await import('../src/client/scene/vector-renderer.js')
  const state={draw:[],drawnFeatures:0,drawCommands:[],entityGroups:new Map()}
  const renderer=createVectorRenderer({getState:()=>state,getVector:()=>({add:spec=>spec}),
    t:key=>key,markSceneDirty(){},syncOverlayCount(){}})
  const features=['#ff5500','#009900'].map((color,index)=>({
    type:'Feature',properties:{class_key:'group-'+index,color,status:'accepted'},
    geometry:{type:'Point',coordinates:[114,30+index]},
  }))
  renderer.drawAgentOverlay(Cesium,{scene:{}},{type:'FeatureCollection',features},'accent','','user')
  assert.deepEqual(state.draw.filter(e=>e.point).map(e=>e.point.color.toCssHexString()),['#ff5500','#009900'])
})

test('review focus updates only the two changed highlights in a 10,000-feature preview',()=>{
  const {viewer,Cesium}=setup()
  let created=0,removed=0
  viewer.entities={add:spec=>{created++;return spec},remove:()=>{removed++}}
  const preview=createVectorPreview()
  const features=Array.from({length:10000},(_,id)=>({id,geometry:{type:'Point',coordinates:[id/100,30]}}))
  preview.showAll(viewer,Cesium,features,0)
  preview.showAll(viewer,Cesium,features,1)
  assert.equal(created,10002)
  assert.equal(removed,2)
  preview.showAll(viewer,Cesium,features.slice(0,4),1)
  assert.equal(created-removed,4)
  preview.clear()
  assert.equal(created,removed)
})
