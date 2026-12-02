import assert from 'node:assert/strict'
import test from 'node:test'
import { segmentInstances } from '../src/client/scene/instance-segment.js'
import { captureOrtho } from '../src/client/scene/ortho-capture.js'

const CLASSES = [{ id: 1, key: 'building', name: '建筑', definition: '屋顶轮廓', color: '#f59e0b' }]

test('segmentInstances routes locate boxes through ONNX refiner with zero VLM trace calls', async () => {
  const modes = []
  let refinerCalls = 0
  const source = {
    read: () => 'crop',
    lonLat: (x, y) => ({ lon: 114.3 + x * 1e-5, lat: 30.5 - y * 1e-5 }),
  }
  const refiner = {
    async segmentBoxes({ boxes }) {
      refinerCalls += 1
      assert.equal(boxes.length, 2)
      return {
        instances: [{ classId: 1, polygon: [[100, 100], [320, 110], [310, 330], [95, 315]] }],
        fallbackBoxes: [boxes[1]],
      }
    },
  }
  const result = await segmentInstances({
    classes: CLASSES,
    meta: { visionInstancesUrl: '/vision', visionGroundedInstances: true },
    grounded: true,
    refiner,
    captureFrame: async () => ({ width: 400, height: 400, source }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body)
      modes.push(body.mode)
      if (body.mode === 'locate') {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            boxes: [{ classId: 1, box: [100, 100, 320, 330] }, { classId: 1, box: [550, 550, 820, 820] }],
          }),
        }
      }
      return {
        ok: true,
        json: async () => ({
          ok: true,
          instances: [{ classId: 1, polygon: [[200, 200], [800, 210], [790, 810], [190, 790]] }],
        }),
      }
    },
  })
  assert.equal(refinerCalls, 1)
  assert.deepEqual(modes, ['locate', 'trace'])
  assert.equal(result.collection.features.length, 2)
  assert.equal(result.report.complete, true)
})

test('segmentInstances surfaces ONNX refiner errors instead of silently falling back to VLM trace', async () => {
  const modes = []
  const source = {
    read: () => 'crop',
    lonLat: (x, y) => ({ lon: 114.3 + x * 1e-5, lat: 30.5 - y * 1e-5 }),
  }
  const brokenRefiner = {
    async segmentBoxes() {
      throw new Error('Invalid rank for input: input_image')
    },
  }
  await assert.rejects(
    () => segmentInstances({
      classes: CLASSES,
      meta: { visionInstancesUrl: '/vision', visionGroundedInstances: true },
      grounded: true,
      refiner: brokenRefiner,
      captureFrame: async () => ({ width: 400, height: 400, source }),
      fetchImpl: async (_url, init) => {
        modes.push(JSON.parse(init.body).mode)
        return {
          ok: true,
          json: async () => ({ ok: true, boxes: [{ classId: 1, box: [100, 100, 300, 300] }] }),
        }
      },
    }),
    (err) => err.code === 'model_failed' && err.stage === 'onnx_refiner' && /Invalid rank/.test(err.detail),
  )
  assert.deepEqual(modes, ['locate'])
})

test('captureOrtho waits for 3D Tilesets and restores FOV when narrowFov=true', async () => {
  const prevDoc = globalThis.document
  globalThis.document = {
    visibilityState: 'visible',
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AA' }),
  }
  try {
    const deg = (v) => (v * Math.PI) / 180
    const tileset = { show: true, tilesLoaded: false }
    let renders = 0
    const canvas = { width: 800, height: 600, clientWidth: 800, clientHeight: 600 }
    const camera = {
      position: { lon: 114.3, lat: 30.5, height: 500 },
      positionCartographic: { longitude: deg(114.3), latitude: deg(30.5), height: 500 },
      heading: 0,
      pitch: -Math.PI / 3,
      roll: 0,
      frustum: { fov: Math.PI / 3, aspectRatio: 800 / 600 },
      setView(v) { this.position = v.destination; this.heading = v.orientation.heading; this.pitch = v.orientation.pitch },
    }
    const viewer = {
      canvas,
      camera,
      resolutionScale: 1,
      scene: {
        pickPositionSupported: true,
        pickPosition: (p) => ({ lon: 114.3 + (p.x - 400) * 1e-5, lat: 30.5 - (p.y - 300) * 1e-5, height: 300 }),
        globe: { tilesLoaded: true },
        primitives: { length: 1, get: () => tileset },
        screenSpaceCameraController: {},
      },
      render() {
        renders += 1
        canvas.width = Math.round(800 * this.resolutionScale)
        canvas.height = Math.round(600 * this.resolutionScale)
        if (renders >= 4) tileset.tilesLoaded = true
      },
    }
    const Cesium = {
      Cartesian2: class { constructor(x, y) { this.x = x; this.y = y } },
      Cartesian3: { fromDegrees: (lon, lat, height = 0) => ({ lon, lat, height }), clone: (v) => ({ ...v }) },
      Cartographic: { fromCartesian: (c) => ({ longitude: deg(c.lon), latitude: deg(c.lat), height: c.height }) },
      Math: { toDegrees: (r) => (r * 180) / Math.PI },
    }
    const cap = await captureOrtho({ viewer, Cesium, narrowFov: true })
    assert.equal(tileset.tilesLoaded, true)
    assert.ok(camera.frustum.fov < Math.PI / 3)
    assert.ok(cap.cameraHeight > 500)
    cap.restore()
    assert.ok(Math.abs(camera.frustum.fov - Math.PI / 3) < 1e-9)
  } finally {
    globalThis.document = prevDoc
  }
})

test('openai-compat thinkingHints disables thinking upfront for qwen3 and remembers for other models', async () => {
  const { createOpenAiCompatBackend } = await import('../src/host/vision/backends/openai-compat.js')
  const thinkingHints = new Set()
  const bodies = []
  const backend = createOpenAiCompatBackend({
    config: { openaiCompat: { baseUrl: 'https://example.test/v1', model: 'qwen3.8-flash' } },
    thinkingHints,
    fetchImpl: async (_url, opts) => {
      bodies.push(JSON.parse(opts.body))
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '[{"bbox_2d":[100,100,300,300],"label":"建筑"}]' } }] }),
      }
    },
  })
  await backend.extractInstances({ data: Buffer.from('jpg'), mediaType: 'image/jpeg', width: 64, height: 64, mode: 'locate', classes: [CLASSES[0]] }, new AbortController().signal)
  assert.equal(bodies[0].enable_thinking, false)

  const bodies2 = []
  const other = createOpenAiCompatBackend({
    config: { openaiCompat: { baseUrl: 'https://example.test/v1', model: 'custom-vl-thinker' } },
    thinkingHints,
    fetchImpl: async (_url, opts) => {
      const body = JSON.parse(opts.body)
      bodies2.push(body)
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: '[{"bbox_2d":[100,100,300,300],"label":"建筑"}]',
              ...(body.enable_thinking === false ? {} : { reasoning_content: 'thought step' }),
            },
          }],
        }),
      }
    },
  })
  await other.extractInstances({ data: Buffer.from('jpg'), mediaType: 'image/jpeg', width: 64, height: 64, mode: 'locate', classes: [CLASSES[0]] }, new AbortController().signal)
  await other.extractInstances({ data: Buffer.from('jpg'), mediaType: 'image/jpeg', width: 64, height: 64, mode: 'locate', classes: [CLASSES[0]] }, new AbortController().signal)
  assert.equal(bodies2[0].enable_thinking, undefined)
  assert.equal(bodies2[1].enable_thinking, false)
})

test('parse-controller auto-switches to onnx once ONNX becomes ready even after restoreSnapshot fallback', async () => {
  const { register } = await import('node:module')
  register('./helpers/react-stub-loader.mjs', import.meta.url)
  const { createParseController } = await import('../src/client/ui/parse-controller.js')
  const controller = createParseController({
    t: (k) => k,
    getCesium: () => null,
    getViewer: () => null,
    getMeta: () => ({}),
  })
  try {
    controller.restoreSnapshot({ version: 2, locator: 'onnx', candidates: [] })
    assert.equal(controller.getState().locator, 'fast', 'ONNX 未就绪前暂退 fast')
    controller.actions.onVisionConfigSync({
      config: { mode: 'openai-compat', openaiCompat: { model: 'qwen3.8-flash', concurrency: 4 }, refiner: { mode: 'onnx-sam', provider: 'auto' } },
      model: { ready: true, baseUrl: '/api/vision-models/tinysam-v1' },
    })
    assert.equal(controller.getState().locator, 'onnx', 'ONNX 就绪后应自动切回 onnx')
  } finally {
    controller.dispose()
  }
})

test('segmentInstances pre-encodes in parallel with locate and emits locating/refining sub-stages', async () => {
  const events = []
  let preEncodeCount = 0
  let segmentCount = 0
  const source = {
    read: () => 'crop-full',
    lonLat: (x, y) => ({ lon: 114.3 + x * 1e-5, lat: 30.5 - y * 1e-5 }),
  }
  const refiner = {
    async preEncode(img) {
      assert.equal(img, 'crop-full')
      preEncodeCount += 1
    },
    async segmentBoxes({ image, boxes }) {
      assert.equal(image, 'crop-full')
      segmentCount += 1
      return { instances: boxes.map((b) => ({ classId: b.classId, polygon: [[100, 100], [320, 110], [310, 330], [95, 315]] })), fallbackBoxes: [] }
    },
  }
  const res = await segmentInstances({
    classes: CLASSES,
    meta: { visionInstancesUrl: '/vision', visionGroundedInstances: true },
    grounded: true,
    refiner,
    captureFrame: async () => ({ width: 400, height: 400, source }),
    onScanTile: (_ring, _live, _retry, stage) => { if (stage) events.push(stage) },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ ok: true, boxes: [{ classId: 1, box: [100, 100, 320, 330] }] }),
    }),
  })
  assert.equal(preEncodeCount, 1)
  assert.equal(segmentCount, 1)
  assert.equal(events[0]?.step, 'locating')
  assert.deepEqual(events[1], { step: 'refining', count: 1 })
  assert.equal(res.collection.features.length, 1)
})

test('extractMaskPolygons handles massive jagged 320x240 masks iteratively without stack overflow', async () => {
  const { extractMaskPolygons } = await import('../src/client/scene/mask-contour.js')
  const w = 320
  const h = 240
  const mask = new Uint8Array(w * h)
  // Serrated star/coastline polygon across 320x240 with >3000 boundary pixels and valid >=2px walls.
  for (let y = 20; y < 220; y += 1) {
    const teeth = (y % 12 < 6) ? 60 : 0
    for (let x = 20; x < 240 + teeth; x += 1) {
      mask[y * w + x] = 1
    }
  }
  const t0 = Date.now()
  const rings = extractMaskPolygons(mask, w, h, { minPixels: 16, maxVertices: 36, maxComponents: 2, normalize: true })
  const elapsed = Date.now() - t0
  assert.ok(rings.length >= 1)
  assert.ok(rings[0].polygon.length <= 36)
  assert.ok(elapsed < 500, `Expected fast iterative simplification, took ${elapsed}ms`)
})

test('extractMaskPolygons smooth=true removes 1px spiky tendrils along straight edges', async () => {
  const { extractMaskPolygons } = await import('../src/client/scene/mask-contour.js')
  const w = 100
  const h = 100
  const mask = new Uint8Array(w * h)
  for (let y = 30; y <= 70; y += 1) {
    for (let x = 20; x <= 80; x += 1) mask[y * w + x] = 1
  }
  // 1px tall spiky tendrils along top edge
  for (let x = 25; x <= 75; x += 6) {
    mask[28 * w + x] = 1
    mask[29 * w + x] = 1
  }
  const smoothed = extractMaskPolygons(mask, w, h, { minPixels: 16, maxVertices: 24, smooth: true, minEpsilon: 0.006, normalize: true })
  assert.equal(smoothed.length, 1)
  assert.ok(smoothed[0].polygon.length <= 8, `Expected clean roof rectangle, got ${smoothed[0].polygon.length} vertices`)
})

test('parseGrounded salvages complete locate detections from truncated arrays and drops synthetic grid lattices', async () => {
  const { parseGrounded } = await import('../src/host/vision/grounded-instances.js')
  const { classWindows } = await import('../src/client/scene/instance-crops.js')
  const { buildSamWorkerSource } = await import('../src/client/scene/sam-worker-source.js')
  const classes = [
    { id: 1, key: 'building', name: '建筑', definition: '屋顶' },
    { id: 3, key: 'vegetation', name: '植被', definition: '树冠' },
  ]
  const realBuilding = { bbox_2d: [68, 203, 134, 305], label: 1 }
  const fakeGrid = []
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      fakeGrid.push({
        bbox_2d: [100 + col * 110, 400 + row * 90, 150 + col * 110, 464 + row * 90],
        label: 3,
      })
    }
  }
  const truncated = JSON.stringify([realBuilding, ...fakeGrid]).slice(0, -18) + ' truncated_tail'
  const parsed = parseGrounded(truncated, { mode: 'locate', classes })
  assert.deepEqual(parsed.boxes, [{ classId: 1, box: [68, 203, 134, 305] }])
  assert.throws(() => parseGrounded('[', { mode: 'locate', classes }))

  const split = classWindows([{ id: 'w0', rect: { left: 0, top: 0, width: 512, height: 512 }, core: { left: 0, top: 0, width: 512, height: 512 } }], classes)
  assert.equal(split.length, 2)
  assert.deepEqual(split.map((w) => w.classIds), [[1], [3]])

  const src = buildSamWorkerSource()
  assert.match(src, /point_labels:\s*new ort\.Tensor\('float32',\s*new Float32Array\(\[2,\s*3,\s*1\]\),\s*\[1,\s*3\]\)/)
  assert.match(src, /boxIoU/)
})
