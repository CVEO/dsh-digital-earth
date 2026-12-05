import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'
import * as Cesium from '../vendor/cesium/index.js'

register('./helpers/react-stub-loader.mjs', import.meta.url)

const readRepo = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('committed 3D annotation lines and polygon outlines use straight ArcType.NONE segments', async () => {
  const { createVectorRenderer } = await import('../src/client/scene/vector-renderer.js')
  const state = { draw: [], drawnFeatures: 0, drawCommands: [], entityGroups: new Map() }
  const specs = []
  const renderer = createVectorRenderer({
    getState: () => state,
    getVector: () => ({ add: (spec) => { specs.push(spec); return spec } }),
    t: (key) => key,
    markSceneDirty() {},
    syncOverlayCount() {},
  })
  const viewer = { scene: { globe: { getHeight: () => 50 } } }
  const lineCoords = [[114, 30, 120], [114.01, 30, 180]]
  const polyCoords = [[[114, 30, 120], [114.01, 30, 150], [114.01, 30.01, 180], [114, 30, 120]]]

  renderer.drawAgentOverlay(Cesium, viewer, {
    type: 'Feature',
    properties: { height_mode: 'absolute' },
    geometry: { type: 'LineString', coordinates: lineCoords },
  }, 'accent', '', 'user')
  assert.equal(specs.at(-1).polyline.arcType, Cesium.ArcType.NONE)

  renderer.drawAgentOverlay(Cesium, viewer, {
    type: 'Feature',
    properties: { height_mode: 'terrain_offset', terrain_offset_m: 5 },
    geometry: { type: 'LineString', coordinates: lineCoords },
  }, 'accent', '', 'user')
  assert.equal(specs.at(-1).polyline.arcType, Cesium.ArcType.NONE)

  renderer.drawAgentOverlay(Cesium, viewer, {
    type: 'Feature',
    properties: { height_mode: 'terrain' },
    geometry: { type: 'LineString', coordinates: lineCoords },
  }, 'accent', '', 'user')
  assert.equal(specs.at(-1).polyline.arcType, undefined)

  renderer.drawAgentOverlay(Cesium, viewer, {
    type: 'Feature',
    properties: { height_mode: 'absolute' },
    geometry: { type: 'Polygon', coordinates: polyCoords },
  }, 'accent', '', 'user')
  assert.equal(specs.at(-1).polyline.arcType, Cesium.ArcType.NONE)
})

test('SunTimeline keeps sunlight active on panel collapse and only pauses playback', () => {
  const ui = readRepo('src/client/ui/sun-timeline.js')
  assert.match(ui, /if \(active === false && playing\) setPlaying\(false\)/)
  assert.doesNotMatch(ui, /if \(active !== false \|\| !enabled\) return/)
  assert.match(ui, /sunRef\.current\?\.restore\(\)/)
})

test('shader workbench disables Apply when no eligible 3D Tiles layer exists and targetHint matches terrain support', () => {
  const cards = readRepo('src/client/ui/cards.js')
  assert.match(cards, /disabled: eligibleCount === 0 \|\| elevation\.busy, onClick: runApply/)
  const messages = readRepo('src/client/messages.js')
  assert.doesNotMatch(messages, /3DGS 与地形不参与/)
  assert.doesNotMatch(messages, /3DGS and terrain are not sampled/)
})
