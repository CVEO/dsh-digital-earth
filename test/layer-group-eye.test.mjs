import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('./helpers/react-stub-loader.mjs', import.meta.url)

const React = (await import('react')).default
const { LayersEntities } = await import('../src/client/ui/layers-entities.js')
const { LayersSurface } = await import('../src/client/ui/layers-surface.js')
const { RowEye } = await import('../src/client/ui/layer-row.js')
const { LayerGroup } = await import('../src/client/ui/layer-group.js')

const t = (key) => key

function findAll(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  if (node.props?.actions) findAll(node.props.actions, predicate, out)
  if (node.props?.children) findAll(node.props.children, predicate, out)
  if (node.children) findAll(node.children, predicate, out)
  return out
}

test('LayersEntities renders visibility eye toggles for annotations, measurements and 3D content groups', () => {
  const overlayCalls = []
  const layerCalls = []
  const tree = LayersEntities({
    t,
    layers: [{ id: 'l1', name: 'Tiles', kind: '3dtiles', visible: true }],
    shaderActive: [],
    agentOverlays: [
      { id: 'a1', kind: 'draw', index: 0, label: 'Draw 1', detail: '1 要素', hidden: false, origin: 'agent' },
      { id: 'm1', kind: 'measure', index: 0, label: 'Measure 1', detail: '10 m', hidden: false, origin: 'agent' },
    ],
    overlayDetails: {},
    overlayExtrusions: {},
    onToggleLayer: (id) => layerCalls.push(id),
    onToggleOverlayVisible: (kind, index, visible) => overlayCalls.push({ kind, index, visible }),
    onFlyLayer: () => {},
    onRemoveLayer: () => {},
    onEditLayerShader: () => {},
  })

  const groups = findAll(tree, (n) => n.type === LayerGroup)
  assert.deepEqual(groups.map((g) => g.props.id), ['annotations', 'measurements', 'content'])
  for (const group of groups) {
    const eyes = findAll(group.props.actions, (n) => n.type === RowEye)
    assert.equal(eyes.length, 1, `group ${group.props.id} should have one visibility eye`)
    assert.equal(eyes[0].props.disabled, false)
    eyes[0].props.onToggle()
  }
  assert.deepEqual(overlayCalls, [
    { kind: 'draw', index: 0, visible: false },
    { kind: 'measure', index: 0, visible: false },
  ])
  assert.deepEqual(layerCalls, ['l1'])
})

test('LayersSurface renders visibility eye toggles for vector, raster, imagery and terrain groups and restores basemap/terrain', () => {
  let imagery = 'esri'
  let terrain = 'arcgis-3d'
  const overlayCalls = []
  const rasterCalls = []
  const render = () =>
    LayersSurface({
      t,
      config: {
        imagery: [{ id: 'esri', name: 'Esri World Imagery' }],
        terrain: [{ id: 'arcgis-3d', name: 'ArcGIS WorldElevation3D' }],
        rasterOverlays: [{ id: 'r1', name: 'WMS 1', type: 'wms', url: 'https://example.test', visible: true }],
      },
      settings: { imagery, terrain },
      terrainActive: terrain,
      importedOverlays: [{ id: 'v1', kind: 'draw', index: 0, label: 'Vec 1', detail: '2 要素', hidden: false, origin: 'import' }],
      overlayDetails: {},
      onSelectImagery: (id) => { imagery = id },
      onSelectTerrain: (id) => { terrain = id },
      onOverlayVisible: (id, visible) => rasterCalls.push({ id, visible }),
      onToggleOverlayVisible: (kind, index, visible) => overlayCalls.push({ kind, index, visible }),
    })

  const groups = findAll(render(), (n) => n.type === LayerGroup)
  assert.deepEqual(groups.map((g) => g.props.id), ['vector', 'raster', 'imagery', 'terrain'])
  for (const group of groups) {
    const eyes = findAll(group.props.actions, (n) => n.type === RowEye)
    assert.equal(eyes.length, 1, `group ${group.props.id} should have one visibility eye`)
    assert.equal(eyes[0].props.disabled, false)
    eyes[0].props.onToggle()
  }
  assert.deepEqual(overlayCalls, [{ kind: 'draw', index: 0, visible: false }])
  assert.deepEqual(rasterCalls, [{ id: 'r1', visible: false }])
  assert.equal(imagery, null)
  assert.equal(terrain, null)

  // Re-render while imagery/terrain are off and click eyes again to re-enable them
  const groupsAfter = findAll(render(), (n) => n.type === LayerGroup)
  const imageryEye = findAll(groupsAfter[2].props.actions, (n) => n.type === RowEye)[0]
  const terrainEye = findAll(groupsAfter[3].props.actions, (n) => n.type === RowEye)[0]
  assert.equal(imageryEye.props.visible, false)
  assert.equal(terrainEye.props.visible, false)
  imageryEye.props.onToggle()
  terrainEye.props.onToggle()
  assert.equal(imagery, 'esri')
  assert.equal(terrain, 'arcgis-3d')
  assert.ok(React)
})
