import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createSceneStatus } from '../src/client/scene/status.js'
import { readRepoFile } from './helpers/source.mjs'

const t = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key)

function makeStatus(overrides = {}) {
  const viewer = {
    camera: { positionCartographic: { longitude: 1.995, latitude: 0.532, height: 812.4 }, heading: 0.3, pitch: -0.7 },
    canvas: { width: 1200, height: 700 },
    resolutionScale: 0.85,
    scene: { globe: { depthTestAgainstTerrain: true, maximumScreenSpaceError: 3 } },
  }
  return createSceneStatus({
    getCesium: () => ({ Math: { toDegrees: (radians) => (radians * 180) / Math.PI } }),
    getViewer: () => viewer,
    getSources: () => ({
      imagery: [{ id: 'esri', name: 'Esri' }],
      terrain: [{ id: 'arc', name: 'ArcGIS' }],
      settings: { imagery: 'esri', terrain: 'arc', quality: 'high', screenshotHud: true },
    }),
    getLayers: () => [
      {
        id: 'l1',
        name: 'Tiles',
        visible: true,
        url: 'https://host/tiles?token=secret',
        tileset: { statistics: { numberOfTilesWithContentReady: 12, numberOfPendingRequests: 1, numberOfTrianglesSelected: 3400 } },
      },
    ],
    getOverlayLayers: () => ({ list: () => [{ id: 'o1', name: 'Flood', opacity: 0.5, visible: true }] }),
    getAgentOverlays: () => ({ drawnFeatures: 3, measuredCount: 5, draw: [1], measure: [2, 3] }),
    getToolMode: () => 'distance',
    getFps: () => 59.6,
    getBusy: () => 'loading',
    t,
    redactUrl: (url) => String(url).replace(/token=[^&]+/, 'token=***'),
    normalizeQuality: (value) => (value === 'high' ? 'high' : 'balanced'),
    ...overrides,
  }).collectSceneStatus()
}

test('status：相机/图层统计/来源/叠加/render 加法字段齐全', async () => {
  const status = await makeStatus()
  assert.equal(status.ready, true)
  assert.deepEqual(status.view, { lon: 114.30508, lat: 30.481355, height: 812, heading: 17, pitch: -40 })
  assert.equal(status.layers[0].tiles, 12)
  assert.equal(status.layers[0].pending, 1)
  assert.equal(status.layers[0].triangles, 3400)
  // token never leaks into status.
  assert.equal(status.layers[0].url, 'https://host/tiles?token=***')
  assert.deepEqual(status.imagery, { id: 'esri', name: 'Esri' })
  assert.deepEqual(status.terrain, { id: 'arc', name: 'ArcGIS' })
  assert.deepEqual(status.raster_overlays, [{ id: 'o1', name: 'Flood', opacity: 0.5, visible: true }])
  assert.deepEqual(status.viewport, { width: 1200, height: 700 })
  assert.deepEqual(status.render, {
    fps: 60,
    idle: false,
    terrain_depth_test: true,
    quality: 'high',
    resolution_scale: 0.85,
    globe_maximum_screen_space_error: 3,
  })
  assert.deepEqual(status.snapshot, { includeHud: true })
  assert.equal(status.measureTool, 'distance')
  assert.deepEqual(status.annotations, { earthwork_sites: [], drawn_features: 3, measured_points: 5, overlays: 3 })
  assert.equal(status.busy, 'loading')
})

test('status：空闲时 fps=null，busy 缺省为空串', async () => {
  const status = await makeStatus({ getFps: () => null, getBusy: () => undefined })
  assert.equal(status.render.fps, null)
  assert.equal(status.render.idle, true)
  assert.equal(status.busy, '')
})

test('拆分：ViewerSurface 只保留 status/ask 的接线', () => {
  const viewer = readRepoFile('src/client/viewer/ViewerSurface.js')
  // 必须是可提升的 function（接线早于其定义；TDZ 会导致白屏）。
  assert.match(viewer, /function collectSceneStatus\(\) \{\r?\n\s+return sceneStatus\.collectSceneStatus\(\)/)
  assert.doesNotMatch(viewer, /const collectSceneStatus\s*=/) 
  assert.match(viewer, /const askAgent = \(\) => askAgentService\.askAgent\(\)/)
  assert.doesNotMatch(viewer, /async function collectSceneStatus\(\) \{/)
  assert.doesNotMatch(viewer, /async function askAgent\(\) \{/)
})
