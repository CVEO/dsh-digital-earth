import test from 'node:test'
import assert from 'node:assert/strict'

import {
  canvasCssSize,
  isBlankCanvasFrame,
  normalizedToCssPosition,
  sampleCssPosition,
  viewportGeoMetadata,
} from '../src/client/scene/screen-coords.js'
import { normalizeSceneRequest } from '../src/host/tools/scene.js'
import { createCaptureTool } from '../src/host/tools/capture.js'
import { rememberCaptureView, pickFromCaptureView } from '../src/client/scene/capture-view.js'
import { createSceneTool } from '../src/host/tools/scene.js'
import { createCommandBridge } from '../src/client/scene/command-bridge.js'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { CAPTURES_DIR } from '../src/host/constants.js'

const DEG_TO_RAD = Math.PI / 180

function fakeCesium() {
  class Cartesian2 {
    constructor(x, y) {
      this.x = x
      this.y = y
    }
  }
  const Cartesian3 = {
    fromDegrees(lon, lat, height = 0) {
      // Simple local ECEF-scale proxy (radius ~6.37e6 m) for unit testing.
      const R = 6378137 + height
      const lonR = lon * DEG_TO_RAD
      const latR = lat * DEG_TO_RAD
      return {
        x: R * Math.cos(latR) * Math.cos(lonR),
        y: R * Math.cos(latR) * Math.sin(lonR),
        z: R * Math.sin(latR),
      }
    },
    distance(a, b) {
      return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    },
  }
  const Cartographic = {
    fromCartesian(c) {
      const r = Math.hypot(c.x, c.y, c.z)
      return {
        longitude: Math.atan2(c.y, c.x),
        latitude: Math.asin(c.z / r),
        height: r - 6378137,
      }
    },
  }
  return {
    Cartesian2,
    Cartesian3,
    Cartographic,
    Math: { toRadians: (d) => d * DEG_TO_RAD },
    defined: (v) => v !== undefined && v !== null,
  }
}

test('canvasCssSize prefers clientWidth/clientHeight and scales physical fallback by resolutionScale', () => {
  assert.deepEqual(
    canvasCssSize({ canvas: { clientWidth: 1000, clientHeight: 800, width: 2000, height: 1600 }, resolutionScale: 2 }),
    { width: 1000, height: 800 },
  )
  assert.deepEqual(
    canvasCssSize({ canvas: { clientWidth: 0, clientHeight: 0, width: 1600, height: 1200 }, resolutionScale: 2 }),
    { width: 800, height: 600 },
  )
  assert.equal(canvasCssSize({ canvas: { clientWidth: 0, clientHeight: 0, width: 0, height: 0 } }), null)
})

test('normalizedToCssPosition maps [0, 1] into [0, width-1] x [0, height-1] without boundary overshoot', () => {
  const Cesium = fakeCesium()
  const size = { width: 1000, height: 500 }
  const tl = normalizedToCssPosition(Cesium, size, 0, 0)
  const mid = normalizedToCssPosition(Cesium, size, 0.5, 0.5)
  const br = normalizedToCssPosition(Cesium, size, 1, 1)
  assert.deepEqual({ x: tl.x, y: tl.y }, { x: 0, y: 0 })
  assert.deepEqual({ x: mid.x, y: mid.y }, { x: 499.5, y: 249.5 })
  assert.deepEqual({ x: br.x, y: br.y }, { x: 999, y: 499 })
})

test('sampleCssPosition respects surface > terrain > ellipsoid > none and rejects degenerate depth picks', () => {
  const Cesium = fakeCesium()
  const pos = new Cesium.Cartesian2(100, 100)

  // Degenerate (0, 0, 0) from pickPosition falls through to terrain
  const viewerTerrain = {
    scene: {
      pickPositionSupported: true,
      pickPosition: () => ({ x: 0, y: 0, z: 0 }),
      globe: { pick: () => Cesium.Cartesian3.fromDegrees(121.5, 31.02, 12.34) },
    },
    camera: {
      getPickRay: () => ({}),
      pickEllipsoid: () => Cesium.Cartesian3.fromDegrees(121.5, 31.02, 0),
    },
  }
  const rTerrain = sampleCssPosition(viewerTerrain, Cesium, pos)
  assert.equal(rTerrain.hit_source, 'terrain')
  assert.ok(Math.abs(rTerrain.point.lon - 121.5) < 1e-6)
  assert.ok(Math.abs(rTerrain.point.height - 12.34) < 0.05)

  // Valid surface hit wins
  const viewerSurface = {
    scene: {
      pickPositionSupported: true,
      pickPosition: () => Cesium.Cartesian3.fromDegrees(121.503, 31.026, 45.67),
      globe: { pick: () => null },
    },
    camera: { getPickRay: () => null, pickEllipsoid: () => null },
  }
  const rSurface = sampleCssPosition(viewerSurface, Cesium, pos)
  assert.equal(rSurface.hit_source, 'surface')
  assert.ok(Math.abs(rSurface.point.height - 45.67) < 0.05)

  // Sky miss returns none
  const viewerSky = {
    scene: { pickPositionSupported: false, globe: { pick: () => null } },
    camera: { getPickRay: () => null, pickEllipsoid: () => null },
  }
  const rSky = sampleCssPosition(viewerSky, Cesium, pos)
  assert.equal(rSky.hit_source, 'none')
  assert.equal(rSky.point, null)
})

test('viewportGeoMetadata computes corners, view_rectangle and output-scaled GSD accurately', () => {
  const Cesium = fakeCesium()
  // Planar linear mapping over a 1000x1000 CSS viewport covering ~0.002 deg x 0.002 deg
  const viewer = {
    canvas: { clientWidth: 1000, clientHeight: 1000, width: 1000, height: 1000 },
    scene: {
      pickPositionSupported: true,
      pickPosition: (p) => {
        const u = p.x / 999
        const v = p.y / 999
        const lon = 121.500 + u * 0.002
        const lat = 31.028 - v * 0.002
        return Cesium.Cartesian3.fromDegrees(lon, lat, 25)
      },
      globe: { ellipsoid: {} },
    },
    camera: {},
  }
  const full = viewportGeoMetadata(viewer, Cesium, 1000, 1000)
  const half = viewportGeoMetadata(viewer, Cesium, 500, 500)
  assert.ok(Math.abs(full.view_rectangle.west - 121.5) < 1e-6)
  assert.ok(Math.abs(full.view_rectangle.east - 121.502) < 1e-6)
  assert.ok(Math.abs(full.view_rectangle.south - 31.026) < 1e-6)
  assert.ok(Math.abs(full.view_rectangle.north - 31.028) < 1e-6)
  assert.equal(full.corners_wgs84.nw.hit_source, 'surface')
  assert.ok(full.ground_resolution_m_per_px > 0.15 && full.ground_resolution_m_per_px < 0.25)
  // Half output image width => ~2x meters per output pixel
  assert.ok(Math.abs(half.ground_resolution_m_per_px / full.ground_resolution_m_per_px - 2) < 0.02)

  // Photogrammetry audit: a 60 m roof-to-ground step across the center stencil
  // must not inflate horizontal GSD via vertical elevation jump.
  const steppedViewer = {
    canvas: { clientWidth: 1000, clientHeight: 1000, width: 1000, height: 1000 },
    scene: {
      pickPositionSupported: true,
      pickPosition: (p) => {
        const u = p.x / 999
        const v = p.y / 999
        const lon = 121.500 + u * 0.002
        const lat = 31.028 - v * 0.002
        const elev = u < 0.5 ? 60 : 0
        return Cesium.Cartesian3.fromDegrees(lon, lat, elev)
      },
      globe: { ellipsoid: {} },
    },
    camera: {},
  }
  const stepped = viewportGeoMetadata(steppedViewer, Cesium, 1000, 1000)
  assert.ok(Math.abs(stepped.ground_resolution_m_per_px - full.ground_resolution_m_per_px) < 0.01)
})

test('isBlankCanvasFrame detects all-black buffers and ignores non-black or stub contexts', () => {
  const blackCtx = { getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }) }
  const litCtx = { getImageData: (x) => ({ data: new Uint8ClampedArray([x > 40 ? 12 : 0, 0, 0, 255]) }) }
  assert.equal(isBlankCanvasFrame(blackCtx, 100, 100), true)
  assert.equal(isBlankCanvasFrame(litCtx, 100, 100), false)
  assert.equal(isBlankCanvasFrame({}, 100, 100), false)
})

test('normalizeSceneRequest validates pick u/v and batch points', () => {
  assert.deepEqual(normalizeSceneRequest({ action: 'pick' }), { action: 'pick', args: {} })
  assert.deepEqual(normalizeSceneRequest({ action: 'pick', u: 0.25, v: 0.75 }), { action: 'pick', args: { u: 0.25, v: 0.75 } })
  assert.deepEqual(
    normalizeSceneRequest({ action: 'pick', points: [{ u: 0.1, v: 0.2 }, { u: 0.8, v: 0.9 }] }),
    { action: 'pick', args: { points: [{ u: 0.1, v: 0.2 }, { u: 0.8, v: 0.9 }] } },
  )
  assert.throws(() => normalizeSceneRequest({ action: 'pick', u: 0.5, points: [{ u: 0.1, v: 0.2 }] }), /not both/)
  assert.throws(() => normalizeSceneRequest({ action: 'pick', u: 1.2 }), /\[0, 1\]/)
  assert.throws(() => normalizeSceneRequest({ action: 'pick', points: [] }), /1 to 16/)
  assert.throws(
    () => normalizeSceneRequest({ action: 'pick', points: Array.from({ length: 17 }, () => ({ u: 0.5, v: 0.5 })) }),
    /1 to 16/,
  )
})

test('command-bridge pick supports batch points and fly uses synchronous setView when duration=0', async () => {
  const Cesium = fakeCesium()
  let setViewCalls = 0
  let flyToCalls = 0
  const viewer = {
    canvas: { clientWidth: 1000, clientHeight: 500, width: 1000, height: 500 },
    scene: {
      pickPositionSupported: true,
      pick: () => null,
      pickPosition: (pos) => Cesium.Cartesian3.fromDegrees(121.5 + pos.x / 1e5, 31.02, 30),
      globe: { pick: () => null, ellipsoid: {} },
    },
    camera: {
      setView: () => { setViewCalls += 1 },
      flyTo: ({ complete }) => { flyToCalls += 1; complete?.() },
    },
    render: () => {},
  }
  const bridge = createCommandBridge({
    getCesium: () => Cesium,
    getViewer: () => viewer,
    getSources: () => ({ imagery: [], terrain: [], settings: {} }),
    getLayers: () => [],
    getMeta: () => ({}),
    getAgentOverlays: () => ({ draw: [], measure: [] }),
    t: (k) => k,
    clampNumber: (v, fallback, min, max) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
      return Math.min(max, Math.max(min, v))
    },
    collectSceneStatus: async () => ({ view: { lon: 121.5, lat: 31.02, height: 500, heading: 0, pitch: -90 } }),
    pickResult: () => ({ picked: false, type: 'none', properties: [] }),
  })

  await bridge.runCommand('fly', { lon: 121.5, lat: 31.02, height: 500, duration: 0 })
  assert.equal(setViewCalls, 1)
  assert.equal(flyToCalls, 0)

  await bridge.runCommand('fly', { lon: 121.5, lat: 31.02, height: 500, duration: 0.5 })
  assert.equal(flyToCalls, 1)

  const batch = await bridge.runCommand('pick', { points: [{ u: 0, v: 0 }, { u: 1, v: 1 }] })
  assert.equal(batch.count, 2)
  assert.equal(batch.results.length, 2)
  assert.equal(batch.results[0].u, 0)
  assert.equal(batch.results[1].u, 1)
  assert.ok(batch.results[1].lon > batch.results[0].lon)
})

test('pick distinguishes Agent, manual and imported entities by identity and samples the unoccluded depth', async () => {
  const Cesium = fakeCesium()
  const agent = { id: 'agent', name: 'Shared label', show: true }
  const user = { id: 'user', name: 'Shared label', show: true }
  const imported = { id: 'import', name: 'Local GeoJSON', show: true }
  const commands = [{ origin: 'agent' }, { origin: 'user' }, { origin: 'import' }]
  const entities = [agent, user, imported]
  const state = {
    drawCommands: commands,
    draw: entities,
    entityGroups: new WeakMap(commands.map((command, index) => [command, [entities[index]]])),
  }
  const viewer = {
    canvas: { clientWidth: 1000, clientHeight: 500, width: 1000, height: 500 },
    scene: {
      pickPositionSupported: true,
      pick: ({ x }) => x < 250 ? (agent.show ? { id: agent } : null) : { id: x < 750 ? user : imported },
      pickPosition: ({ x }) => Cesium.Cartesian3.fromDegrees(121.503, 31.026, x < 250 && !agent.show ? 32 : 80),
      globe: {},
    },
    camera: {},
    render: () => {},
  }
  const bridge = createCommandBridge({
    getCesium: () => Cesium,
    getViewer: () => viewer,
    getSources: () => ({}),
    getAgentOverlays: () => state,
    clampNumber: (value, fallback) => value ?? fallback,
    pickResult: (_position, hit) => hit ? { picked: true, type: 'entity', name: hit.id.name }
      : { picked: false, type: 'none', properties: [] },
  })
  const { results: [throughAgent, manual, local] } = await bridge.runCommand('pick', {
    points: [{ u: 0.1, v: 0.5 }, { u: 0.5, v: 0.5 }, { u: 0.9, v: 0.5 }],
  })
  assert.equal(throughAgent.overlay_hit, true)
  assert.equal(throughAgent.overlay_name, agent.name)
  assert.equal(throughAgent.picked, false)
  assert.equal(throughAgent.height, 32)
  assert.equal(throughAgent.hit_source, 'surface')
  assert.equal(manual.overlay_hit, undefined)
  assert.equal(manual.name, user.name)
  assert.equal(manual.height, 80)
  assert.equal(local.overlay_hit, undefined)
  assert.equal(local.name, imported.name)
  assert.deepEqual(state.draw.map((entity) => entity.show), [true, true, true])
})

test('capture_id binds pick to the latest same-session view and rejects camera, viewport and visibility changes', () => {
  const matrix = Array(16).fill(0)
  const primitive = { show: true }
  const viewer = {
    canvas: { clientWidth: 1000, clientHeight: 500, width: 1000, height: 500 },
    camera: { viewMatrix: matrix, frustum: { projectionMatrix: matrix.slice() } },
    scene: { primitives: { length: 1, get: () => primitive } },
    resolutionScale: 1,
    resize() {
      this.canvas.width = this.canvas.clientWidth * this.resolutionScale
      this.canvas.height = this.canvas.clientHeight * this.resolutionScale
    },
  }
  const id = rememberCaptureView(viewer, 's1')
  const pick = () => viewer.resolutionScale
  viewer.resolutionScale = 0.5
  viewer.resize()
  assert.equal(pickFromCaptureView(viewer, 's1', id, pick), 1)
  assert.equal(viewer.resolutionScale, 0.5)
  assert.throws(() => pickFromCaptureView(viewer, 's2', id, pick), /stale_capture/)
  matrix[12] = 1
  assert.throws(() => pickFromCaptureView(viewer, 's1', id, pick), /stale_capture/)
  matrix[12] = 0
  viewer.canvas.clientHeight = 600
  assert.throws(() => pickFromCaptureView(viewer, 's1', id, pick), /stale_capture/)
  viewer.canvas.clientHeight = 500
  primitive.show = false
  assert.throws(() => pickFromCaptureView(viewer, 's1', id, pick), /stale_capture/)
  primitive.show = true
  const nextId = rememberCaptureView(viewer, 's1')
  assert.notEqual(nextId, id)
  assert.throws(() => pickFromCaptureView(viewer, 's1', id, pick), /stale_capture/)
  assert.deepEqual(normalizeSceneRequest({ action: 'pick', capture_id: id }), { action: 'pick', args: { capture_id: id } })
  assert.throws(() => normalizeSceneRequest({ action: 'pick', capture_id: 'invalid' }), /capture_id/)
})

test('batch rendering retains all coordinates with large 3D Tiles attributes', () => {
  const results = Array.from({ length: 16 }, (_, index) => ({
    u: index / 16, v: 0.5, lon: 121.5 + index / 1000, lat: 31.02, height: 45,
    hit_source: 'surface', picked: true, type: 'tile-feature',
    properties: [{ name: 'description', value: 'A'.repeat(400) }],
  }))
  const [block] = createSceneTool({}).output.render({}, { count: 16, results, height_reference: 'ellipsoid' })
  const decoded = JSON.parse(block.text)
  assert.equal(decoded.results.length, 16)
  assert.equal(decoded.results[15][2], results[15].lon)
})

test('createCaptureTool propagates and renders view_rectangle, corners_wgs84 and ground_resolution_m_per_px', async () => {
  await fs.mkdir(CAPTURES_DIR, { recursive: true })
  const dummyPath = join(CAPTURES_DIR, `test-geo-capture-${Date.now()}.jpg`)
  await fs.writeFile(dummyPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  try {
    const fakeBridge = {
      connectedSessions: () => ['s1'],
      sessions: () => ['s1'],
      hasSession: () => true,
      latestSession: () => 's1',
      run: async () => ({
        path: dummyPath,
        width: 1280,
        height: 720,
        hud_hidden: true,
        capture_id: 'a'.repeat(32),
        camera: { lon: 121.504, lat: 31.026, height: 600, heading: 0, pitch: -90 },
        center: { lon: 121.504, lat: 31.026, height: 28.5, hit_source: 'surface' },
        view_rectangle: { west: 121.501, south: 31.024, east: 121.507, north: 31.028 },
        corners_wgs84: {
          nw: { lon: 121.501, lat: 31.028, height: 25, hit_source: 'surface' },
          ne: { lon: 121.507, lat: 31.028, height: 25, hit_source: 'surface' },
          se: { lon: 121.507, lat: 31.024, height: 25, hit_source: 'surface' },
          sw: { lon: 121.501, lat: 31.024, height: 25, hit_source: 'surface' },
        },
        ground_resolution_m_per_px: 0.425,
        height_reference: 'ellipsoid',
      }),
    }
    const tool = createCaptureTool(fakeBridge)
    const value = await tool.execute({}, { sessionId: 's1' })
    assert.deepEqual(value.view_rectangle, { west: 121.501, south: 31.024, east: 121.507, north: 31.028 })
    assert.equal(value.ground_resolution_m_per_px, 0.425)
    assert.equal(value.corners_wgs84.nw.lon, 121.501)
    const rendered = tool.output.render({}, value)[0].text
    assert.match(rendered, /View bbox \(WGS84\): 121\.501\.\.121\.507 E, 31\.024\.\.31\.028 N/)
    assert.match(rendered, /gsd=0\.425 m\/px/)
    assert.equal(value.capture_id, 'a'.repeat(32))
    assert.match(rendered, /capture_id=a{32}/)
  } finally {
    await fs.rm(dummyPath, { force: true })
  }
})
