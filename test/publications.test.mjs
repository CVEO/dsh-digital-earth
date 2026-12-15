import { test } from 'node:test'
import { createRequire, register } from 'node:module'
import { delimiter, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createAnnotationActions } from '../src/client/scene/annotation-actions.js'
import { createOverlayActions } from '../src/client/scene/overlay-actions.js'
import { applyOverlayHidden, buildAgentOverlayList, clearAgentOverlays, overlayRowsWithEntities, removeAgentOverlay, removeAgentOverlayRows } from '../src/client/scene/agent-overlays.js'
import { normalizeSceneSnapshot, writeSceneSnapshot, SCENE_STORE_MAX_BYTES } from '../src/client/scene-store.js'
import { restoreDrawCommands } from '../src/client/scene/publications.js'

register('./helpers/react-stub-loader.mjs',import.meta.url)
const { createMapWorkspace } = await import('../src/client/scene/map-workspace.js')
const options = { versioned:true, toolId:'analysis' }
function fixture() {
  const state = { drawCommands:[], draw:[], drawnFeatures:0, measureCommands:[], entityGroups:new WeakMap() }
  const viewer = { entities:{ remove(){} } }
  const collection = { type:'FeatureCollection', features:[{type:'Feature',id:'f1',
    properties:{name:'Frozen parcel',height_m:5}, geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}}] }
  function draw(geojson, style, caption, origin) {
    const command = {geojson,style,caption,origin,drawn:geojson.features.length}
    const entity = {show:true}
    state.draw.push(entity)
    state.drawCommands.push(command)
    state.drawnFeatures += command.drawn
    state.entityGroups.set(command,[entity])
    if (caption === 'failure') throw Error('draw_failed')
  }
  const deps = { state:{current:state}, viewerRef:{current:viewer}, cesiumRef:{current:{}},
    drawAgentOverlay:(_,__,...args)=>draw(...args), onChanged(){}, t:key=>key, publicationsReady:true }
  return {state,viewer,draw,collection,deps}
}
function workspace(data,owner='owner') {
  return createMapWorkspace({ref:{current:data.deps}},owner,()=>true)
}

test('published layers wait for restore, keep immutable owner ids and roll back failed draws',()=>{
  const data=fixture(), map=workspace(data), other=workspace(data,'other')
  const {deps,state,collection}=data
  deps.publicationsReady=false
  assert.equal(map.hasPublication('v1'),null)
  assert.equal(map.publish('v1',collection,'Test',options),false)
  deps.publicationsReady=true
  assert.equal(map.publish('v1',collection,'failure',options),false)
  assert.deepEqual([state.drawnFeatures,state.draw.length,state.drawCommands.length],[0,0,0])
  assert.equal(map.publish('v1',collection,'Test',options),true)
  assert.equal(map.hasPublication('v1'),true)
  assert.equal(other.hasPublication('v1'),false)
  assert.equal(other.showPublication('v1',false),false)
  assert.equal(map.publish('v1',collection,'Test',options),true)
  assert.equal(map.publish('v1',collection,'Overwrite'),false)
  collection.features[0].properties.name='External mutation'
  assert.equal(state.drawCommands[0].geojson.features[0].properties.name,'Frozen parcel')
  assert.equal(map.showPublication('v1',false),true)
  assert.equal(state.draw[0].show,false)
  const snapshot=normalizeSceneSnapshot(writeSceneSnapshot('A',{annotations:{draw:state.drawCommands}}))
  const next=fixture(), restored=workspace(next)
  restoreDrawCommands(next.state,next.viewer,[...snapshot.annotations.draw,...snapshot.annotations.draw],next.draw)
  applyOverlayHidden(next.state)
  assert.equal(next.state.draw.length,1)
  assert.equal(next.state.draw[0].show,false)
  assert.equal(restored.hasPublication('v1'),true)
  assert.equal(restored.showPublication('v1',true),true)
  assert.equal(next.state.draw[0].show,true)
  assert.deepEqual(buildAgentOverlayList(next.state)[0].publication,{layerId:'v1',toolId:'analysis'})
  assert.equal(map.publish('legacy',collection,'Test'),true)
  assert.equal(map.hasPublication('legacy'),false)
  assert.equal(map.publish('legacy',collection,'Test',options),false)
  assert.equal(map.publish('legacy',collection,'Ordinary replacement'),true)
})

test('annotation edits, geometry, extrusion, agent notes, bulk clears and marquee deletions cannot alter editions',async()=>{
  const data=fixture(), map=workspace(data)
  const {state,viewer,deps,collection}=data
  assert.equal(map.publish('v1',collection,'Test',options),true)
  const command=state.drawCommands[0], feature=command.geojson.features[0]
  const before=structuredClone(command)
  const actions=createAnnotationActions({stateRef:deps.state,viewerRef:deps.viewerRef,
    getSelection:()=>({command,feature}),draw:()=>assert.fail('unexpected replay'),t:deps.t,showToast(){}})
  assert.equal(actions.update({name:'mutate'}),false)
  assert.equal(actions.geometry({id:'f1',geometry:feature.geometry}),false)
  assert.equal(actions.toggleLayerExtrusion(0),false)
  assert.equal(actions.removeFeature(0,0),false)
  assert.equal(actions.remove(),false)
  assert.throws(()=>actions.updateNote('f1','different'),/annotation_update_failed/)
  assert.equal(map.publish('legacy',collection,'Test'),true)
  const selection=overlayRowsWithEntities(state)
  assert.equal(removeAgentOverlayRows(state,viewer,selection),1)
  assert.equal(clearAgentOverlays(state,viewer,'draw',{origin:'user'}).removed,0)
  assert.deepEqual(state.drawCommands,[before])
  let message
  const overlays=createOverlayActions({getState:()=>state,t:deps.t,showToast(){},onChanged(){},
    confirm:async args=>{message=args.message;return true},
    remove:(kind,index)=>removeAgentOverlay(state,viewer,kind,index)})
  assert.equal(await overlays.onClearAnnotations(),false)
  await overlays.onRemoveAgentOverlay('draw',0)
  assert.equal(message,'layers.editionDetach')
  assert.equal(map.hasPublication('v1'),false)
  assert.equal(collection.features[0].properties.name,'Frozen parcel')
})

test('snapshot compaction cannot persist a partial publication as a complete edition',()=>{
  const data=fixture()
  data.collection.features.push({type:'Feature',properties:{note:'x'.repeat(SCENE_STORE_MAX_BYTES)},geometry:{type:'Point',coordinates:[0,1]}})
  workspace(data).publish('v1',data.collection,'Test',options)
  const snapshot=writeSceneSnapshot('A',{annotations:{draw:data.state.drawCommands}})
  assert.equal(snapshot.annotations.draw.length,0)
  assert.equal(snapshot.compacted.dropped_features,2)
})

const modules=process.env.EARTH_UI_MODULES?.split(delimiter)
test('Chromium: edition opens by tool and stable id, remains read-only and can be detached', {
  skip:modules?false:'Requires EARTH_UI_MODULES and Chromium',
},async t=>{
  const require=createRequire(import.meta.url)
  const {chromium}=require(require.resolve('playwright-core',{paths:modules}))
  const code=buildSync({bundle:true,write:false,platform:'browser',nodePaths:modules.map(dir=>resolve(dir,'node_modules')),
    define:{'process.env.NODE_ENV':'"production"'},stdin:{resolveDir:process.cwd(),contents:`
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {LayersPanel} from './src/client/ui/layers-panel.js'
      import {VectorCard} from './src/client/ui/vector-card.js'
      import {openMapWorkspace,useMapWorkspace} from './src/client/scene/map-workspace.js'
      import {removeAgentOverlay,buildAgentOverlayList} from './src/client/scene/agent-overlays.js'
      const {state,viewer,collection,deps}=(${fixture.toString()})()
      const h=React.createElement
      window.events=[]
      function App(){
        const [overlayRev,change]=React.useReducer(n=>n+1,0)
        const [publicationsReady,set]=React.useState(false)
        useMapWorkspace('earth',{...deps,sessionId:'A',overlayRev,publicationsReady,onChanged:change})
        React.useEffect(()=>{
          const map=window.map=openMapWorkspace('earth','A','owner')
          window.ready=()=>set(true)
          window.publish=()=>map.publish('version-1',collection,'Test',{versioned:true,toolId:'analysis'})
          return map.onPublicationsChanged(()=>events.push(map.hasPublication('version-1')))
        },[])
        const command=state.drawCommands[0]
        return h(React.Fragment,null,h(LayersPanel,{
          surfaceId:'earth',sessionId:'A',embedded:true,layers:[],config:{},settings:{},t:deps.t,
          agentOverlays:buildAgentOverlayList(state),openTool:(...args)=>{window.request=args},
          onToggleOverlayVisible:(_,__,show)=>map.showPublication('version-1',show),
          onRemoveAgentOverlay:(kind,index)=>{removeAgentOverlay(state,viewer,kind,index);change()},
        }),command&&h(VectorCard,{t:deps.t,embedded:true,
          selection:{command,feature:command.geojson.features[0],title:'Test',rows:[]}}))
      }
      createRoot(document.body).render(h(App))
    `}})
  const browser=await chromium.launch({headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  t.after(()=>assert.deepEqual(errors,[]))
  page.setDefaultTimeout(3000)
  await page.addScriptTag({content:code.outputFiles[0].text})
  await page.waitForFunction(()=>!!window.map)
  assert.equal(await page.evaluate(()=>map.hasPublication('version-1')),null)
  await page.evaluate(()=>ready())
  await page.waitForFunction(()=>events.at(-1)===false)
  assert.equal(await page.evaluate(()=>publish()),true)
  await page.waitForFunction(()=>events.at(-1)===true)
  const row=page.locator('.mv-published-layer')
  const button=name=>row.getByRole('button',{name,exact:true})
  await button('layers.editionOpen').click()
  assert.deepEqual(await page.evaluate(()=>request),['analysis',{edition:'version-1'}])
  assert.equal(await page.locator('.mv-vector-edit').count(),0)
  assert.equal(await page.getByText('annotation.delete').count(),0)
  assert.equal(await page.locator('[data-group="annotations"] .mv-layer').count(),0)
  await button('btn.hidden').click()
  await button('btn.visible').waitFor()
  await button('layers.more').click()
  await button('layers.removeFromScene').click()
  await page.waitForFunction(()=>events.at(-1)===false)
  assert.equal(await row.count(),0)
})
