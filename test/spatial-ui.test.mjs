import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('./helpers/react-stub-loader.mjs', import.meta.url)

const { SpatialTool } = await import('../src/client/ui/spatial-tool.js')
const { EarthworkTool } = await import('../src/client/ui/earthwork-tool.js')
const { SunTimeline } = await import('../src/client/ui/sun-timeline.js')
const { AnalysisCard } = await import('../src/client/ui/cards.js')
const { ProfileBody } = await import('../src/client/ui/tool-windows.js')
const { MESSAGES } = await import('../src/client/messages.js')

const t = (key, vars) => {
  let out = MESSAGES.zh[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v))
  return out
}

function collectByClass(node, cls, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collectByClass(child, cls, out)
    return out
  }
  const className = String(node.props?.className ?? '')
  if (className.split(/\s+/).includes(cls)) out.push(node)
  collectByClass(node.children ?? node.props?.children, cls, out)
  return out
}

function collectText(node, out = []) {
  if (node == null || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out)
    return out
  }
  collectText(node.children ?? node.props?.children, out)
  return out
}

test('SpatialTool renders structured cards, readiness badges and segmented clip toggle', () => {
  for (const operation of ['flood', 'clip', 'skyline']) {
    const tree = SpatialTool({
      operation,
      t,
      getViewer: () => null,
      getLayers: () => [{ id: 'tiles-1', name: 'Google 3D Tiles', visible: true, kind: 'tiles' }],
      getTerrainActive: () => true,
      active: true,
    })
    assert.ok(collectByClass(tree, 'mv-sp').length >= 1, `${operation} uses .mv-sp`)
    assert.ok(collectByClass(tree, 'mv-sp-card').length === 2, `${operation} splits target & params cards`)
    assert.ok(collectByClass(tree, 'mv-sp-run').length === 1, `${operation} has full-width primary CTA`)
    if (operation === 'clip') {
      assert.equal(collectByClass(tree, 'mv-sp-seg-btn').length, 2, 'clip renders 2 segmented direction pills')
    }
  }
})

test('EarthworkTool displays terrain & boundary readiness cards and design elevation controls', () => {
  const tree = EarthworkTool({
    t,
    active: true,
    getViewer: () => null,
    getEarthworkSites: () => [],
    getTerrainActive: () => false,
  })
  assert.equal(collectByClass(tree, 'mv-sp-card').length, 2)
  const statuses = collectByClass(tree, 'mv-sp-status')
  assert.equal(statuses.length, 2)
  assert.ok(collectText(tree).join(' ').includes('需启用地形'))
})

test('ProfileBody keeps two selects in structured parameter card', () => {
  const tree = ProfileBody({
    t,
    analysis: null,
    onStartProfile: () => {},
    getLayers: () => [],
    getTerrainActive: () => false,
  })
  assert.equal(collectByClass(tree, 'mv-sp-card').length, 1)
  assert.equal(collectByClass(tree, 'mv-sp-run').length, 1)
})

test('SunTimeline renders hero header and hint banner', () => {
  const tree = SunTimeline({
    t,
    getCesium: () => ({}),
    getViewer: () => null,
    getLayers: () => [],
    active: true,
  })
  assert.equal(collectByClass(tree, 'mv-sun-hero').length, 1)
  assert.equal(collectByClass(tree, 'mv-sp-lead').length, 1)
})

test('AnalysisCard renders 2-3 KPI summary tiles for flood and earthwork results', () => {
  const floodCard = AnalysisCard({
    t,
    onClose: () => {},
    state: {
      operation: 'flood',
      layerName: 'HK Tiles',
      result: { water_height: 15, area_km2: 0.42, inundated_km2: 0.12, inundated_ratio: 0.285, depth_max_m: 8.4, depth_mean_m: 3.1, samples_inundated: 20, samples_with_data: 70, region: { west: 114.18, south: 22.30, east: 114.19, north: 22.31 } },
    },
  })
  assert.equal(collectByClass(floodCard, 'mv-analysis-kpis').length, 1)
  assert.equal(collectByClass(floodCard, 'mv-analysis-kpi').length, 3)

  const earthCard = AnalysisCard({
    t,
    onClose: () => {},
    state: {
      operation: 'earthwork',
      result: { design_height: 20, footprint_m2: 1200, terrain_surface_m2: 1250, coverage_ratio: 1, missing_m2: 0, samples_with_data: 100, samples_total: 100, max_edge_m: 12, cut_m3: 4500, fill_m3: 1200, net_cut_m3: 3300 },
    },
  })
  assert.equal(collectByClass(earthCard, 'mv-analysis-kpis').length, 1)
  assert.equal(collectByClass(earthCard, 'mv-analysis-kpi').length, 3)
  assert.ok(collectText(earthCard).join(' ').includes('4500.0 m³'))
})
