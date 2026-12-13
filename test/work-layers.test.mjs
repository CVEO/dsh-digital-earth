import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { delimiter, resolve } from 'node:path'
import { buildSync } from 'esbuild'
import { createWorkLayers, workTree } from '../src/client/scene/work-layers.js'
import { pickVectorPreview } from '../src/client/scene/vector-preview.js'

function fixture() {
  const items = new Set()
  const viewer = {
    entities:{ add(entity) { items.add(entity); return entity }, remove:entity => items.delete(entity) },
    scene:{ pick:() => ({ id:[...items][0] }) }, camera:{ flyTo:args => { viewer.flight = args } },
  }
  const engine = { Cartesian3:{ fromDegrees:(x,y,z) => ({ x,y,z }) }, Cartographic:{},
    Color:{ fromCssColorString:color => color }, SceneTransforms:{ worldToWindowCoordinates:(_,p) => p } }
  const features = ['tree','roof'].map((code,i) => ({
    id:'row/'+code, geometry:{ type:'Point', coordinates:[i+1,2] },
    properties:{ code, status:'pending', color:'#111111' },
  }))
  const opened = []
  const group = {
    id:'project-A/2026/reference', name:'Draft buildings and trees', features, focus:[1,2,500,0],
    classes:features.map(({ properties:{code} }) => ({ id:code, name:code, color:'#111111' })),
    classOf:feature => feature.properties.code,
    onPick:(id,open) => open('picked', id), onOpen:(category,open) => open('review', category),
    actions:[{ id:'add', label:'Append', run:open => open('append') }],
  }
  const deps = { viewerRef:{current:viewer}, cesiumRef:{current:engine}, openTool:(...args) => opened.push(args) }
  return { items, viewer, engine, features, group, opened, deps }
}

test('work layers wait for viewer boot, preserve entity identity and release layer subscriptions on disposal', () => {
  const { items, viewer, engine, group, opened, deps } = fixture()
  let boot
  deps.viewerRef.current = null
  deps.subscribeViewerReady = fn => { boot = fn; return () => { boot = null } }
  const host = createWorkLayers('earth','A',{current:deps})
  const map = host.connect('test',()=>{},()=>true)
  const stats = []
  map.onWorkLayersChanged(rows => stats.push(rows[0]?.visible))
  map.setWorkLayers([group])
  assert.equal(items.size,0)
  deps.viewerRef.current = viewer
  boot()
  const original = [...items]
  map.setWorkLayers([{ ...group, features:group.features.slice().reverse() }])
  assert.equal(items.size,2)
  assert.ok(original.every(item => items.has(item)))
  assert.equal(workTree('earth','B').length,0)
  const [row] = workTree('earth','A')
  assert.equal(pickVectorPreview(viewer,{}),true)
  const unsubscribe = map.onPick(id => opened.push(['internal',id]))
  pickVectorPreview(viewer,{})
  unsubscribe()
  assert.deepEqual(opened,[['picked','row/tree'],['internal','row/tree']])
  row.toggleClass('tree')
  assert.deepEqual(map.inBox(engine,{x1:0,y1:0,x2:10,y2:10}),['row/roof'])
  assert.deepEqual(stats,[2,1])
  assert.deepEqual(group.features.map(f=>f.properties.status),['pending','pending'])
  assert.throws(()=>map.setWorkLayers([{ ...group, features:[group.features[0],group.features[0]] }]),/invalid_work_layer/)
  assert.equal(items.size,1)
  const replacement = host.connect('test',()=>{},()=>true)
  replacement.setWorkLayers([{ ...group, features:[] }])
  map.clearWorkLayers()
  row.open()
  assert.equal(opened.length,2)
  assert.equal(workTree('earth','A').length,1)
  assert.equal(items.size,0)
  replacement.setWorkLayers([group])
  host.dispose()
  assert.equal(items.size,0)
  assert.equal(boot,null)
  assert.deepEqual(workTree('earth','A'),[])
  assert.deepEqual(replacement.workLayerStats(),[])
  assert.equal(pickVectorPreview(viewer,{}),false)
  assert.throws(()=>replacement.setWorkLayers([group]),/surface_closed/)
})

const modules = process.env.EARTH_UI_MODULES?.split(delimiter)
test('Chromium: the scene tree opens, styles and detaches drafts across tabs without modifying records', {
  skip:modules ? false : 'Requires EARTH_UI_MODULES and Chromium',
},async t => {
  const require = createRequire(import.meta.url)
  const { chromium } = require(require.resolve('playwright-core',{paths:modules}))
  const code = buildSync({
    bundle:true, write:false, platform:'browser', nodePaths:modules.map(dir=>resolve(dir,'node_modules')),
    define:{ 'process.env.NODE_ENV':'"production"' },
    stdin:{ resolveDir:process.cwd(), contents:`
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { CSS } from './src/client/ui/css.js'
      import { LayersPanel } from './src/client/ui/layers-panel.js'
      import { openMapWorkspace, useMapWorkspace } from './src/client/scene/map-workspace.js'
      import { pickVectorPreview } from './src/client/scene/vector-preview.js'
      const { items, viewer, deps, group, opened } = (${fixture.toString()})()
      const waiting = new Set()
      deps.subscribeViewerReady = fn => {
        if (deps.viewerRef.current) fn(deps.viewerRef.current)
        else waiting.add(fn)
        return () => waiting.delete(fn)
      }
      const h = React.createElement
      const root = createRoot(document.querySelector('main'))
      function App({sessionId}) {
        useMapWorkspace('earth',{...deps,sessionId})
        React.useEffect(()=>{
          const map = openMapWorkspace('earth',sessionId,'owner')
          window.map = map
          // A restored AI results table subscribes before the viewer starts.
          deps.viewerRef.current = null
          const stop = map.onPreviewPick(id => { window.earlyPick = id })
          deps.viewerRef.current = viewer
          for (const fn of waiting) fn(viewer)
          map.preview([{ ...group.features[0],id:'restored-draft' }])
          pickVectorPreview(viewer,{})
          stop()
          map.clearPreview()
          map.setWorkLayers([group])
          map.preview([{ ...group.features[0],id:'temp' }])
          map.clearPreview()
          window.pick = () => pickVectorPreview(viewer,{})
          window.state = () => ({ opened, flight:viewer.flight, colors:[...items].map(e=>e.point.color),
            records:group.features, stats:map.workLayerStats() })
        },[sessionId])
        return h(React.Fragment,null,h('style',null,CSS),h(LayersPanel,{
          sessionId,surfaceId:'earth',embedded:true,layers:[],settings:{},t:k=>k,
          config:{ rasterOverlays:Array.from({length:30},(_,i)=>({id:'tile-'+i,name:'Tile '+i,kind:'xyz'})) },
        }))
      }
      window.load = sessionId => root.render(h(App,{sessionId}))
      load('A')
    ` },
  })
  const browser = await chromium.launch({headless:true})
  t.after(()=>browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(3000)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  t.after(()=>assert.deepEqual(errors,[]))
  await page.route('**/*',route => route.fulfill({contentType:'text/html',body:
    '<!doctype html><div class="mv-root"><main class="mv-dock-panel" style="width:280px;height:610px;pointer-events:auto"></main></div>'}))
  await page.goto('http://localhost/')
  await page.addScriptTag({content:code.outputFiles[0].text})
  const tree = page.locator('.mv-work-tree')
  const button = name => tree.getByRole('button',{ name, exact:true })
  const state = () => page.evaluate(()=>state())
  await tree.waitFor()
  assert.equal(await page.evaluate(()=>window.earlyPick),'restored-draft')
  const before = await state()
  assert.equal(before.colors.length,2)
  await page.getByRole('tab',{ name:'layers.tab.surface' }).click()
  assert.equal(await tree.evaluate(el=>el.scrollHeight<=el.clientHeight),true)
  await button('layers.workOpen').click()
  await page.getByRole('tab',{ name:'layers.tab.3d' }).click()
  await button('layers.more').click()
  await button('btn.flyTo').click()
  await button('Append').click()
  const child = tree.locator('.mv-work-detail .mv-layer').first()
  await child.getByRole('button',{name:'layers.workOpen'}).click()
  await page.evaluate(()=>pick())
  assert.deepEqual((await state()).opened,[['review',undefined],['append'],['review','tree'],['picked','row/tree']])
  assert.equal((await state()).flight.destination.z,500)
  await child.locator('input').fill('#ff0000')
  assert.ok((await state()).colors.includes('#ff0000'))
  await child.getByRole('button',{name:'btn.hidden'}).click()
  assert.equal((await state()).colors.length,1)
  await button('layers.workDetach').click()
  assert.equal((await state()).colors.length,0)
  await button('layers.workRestore').click()
  assert.equal((await state()).colors.length,1)
  await page.evaluate(()=>load('B'))
  await page.waitForFunction(()=>state().colors.length===2)
  await page.evaluate(()=>load('A'))
  await page.waitForFunction(()=>state().colors.length===1)
  await child.getByRole('button',{name:'btn.visible'}).click()
  assert.ok((await state()).colors.includes('#ff0000'))
  await button('layers.workResetColor').click()
  assert.deepEqual((await state()).colors,before.colors)
  assert.deepEqual((await state()).records,before.records)
  assert.equal(await tree.evaluate(el=>el.scrollWidth<=el.clientWidth),true)
  await page.evaluate(()=>map.clearWorkLayers())
  await tree.waitFor({state:'detached'})
  assert.equal((await state()).colors.length,0)
})
