import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSelectionHighlight } from '../src/client/scene/selection-highlight.js'

test('selection highlight: tints Cesium3DTileFeature & restores original color on clear', () => {
  class FakeFeature {
    constructor(color) {
      this.color = color
      this.tileset = { isDestroyed: () => false }
    }
  }
  const removed = []
  const added = []
  let renders = 0
  const viewer = {
    entities: {
      add(spec) { const ent = { id: 'beacon', ...spec }; added.push(ent); return ent },
      remove(ent) { removed.push(ent) },
    },
    scene: { requestRender() { renders += 1 } },
  }
  const Cesium = {
    Cesium3DTileFeature: FakeFeature,
    Color: {
      WHITE: { r: 1, g: 1, b: 1, a: 1 },
      clone: (c) => ({ ...c }),
      fromCssColorString: (hex) => ({
        hex,
        withAlpha: (a) => ({ hex, alpha: a }),
      }),
    },
  }
  const orig = { r: 1, g: 1, b: 1, a: 1 }
  const feature = new FakeFeature(orig)
  const hl = createSelectionHighlight({ getViewer: () => viewer, getCesium: () => Cesium })

  hl.apply({ picked: feature, anchor: { x: 1, y: 2, z: 3 } })
  assert.equal(feature.color.hex, '#38bdf8')
  assert.equal(added.length, 2)
  assert.equal(renders >= 1, true)

  hl.clear()
  assert.deepEqual(feature.color, orig)
  assert.equal(removed.length, 2)
})

test('selection highlight: handles destroyed tilesets & missing viewer gracefully', () => {
  class FakeFeature {
    constructor() {
      this.color = { r: 1 }
      this.tileset = { isDestroyed: () => true }
    }
  }
  const hl = createSelectionHighlight({ getViewer: () => null, getCesium: () => null })
  assert.doesNotThrow(() => hl.apply({ picked: new FakeFeature(), anchor: { x: 0, y: 0, z: 0 } }))
  assert.doesNotThrow(() => hl.clear())
})

import { extractRadialBuildingRadii, buildRadialFootprintRing } from '../src/client/scene/building-footprint.js'

test('building footprint: traces rectangular roof edge drop instead of fixed circle', () => {
  const steps = [4, 8, 12, 16, 20, 26, 32, 38, 46]
  const samples = []
  for (let b = 0; b < 16; b += 1) {
    const rad = (b * 2 * Math.PI) / 16
    for (const d of steps) {
      const north = Math.abs(d * Math.cos(rad))
      const east = Math.abs(d * Math.sin(rad))
      // Synthetic tower: 63 m roof inside 10 m N/S × 22 m E/W, 5 m ground outside.
      samples.push(north <= 10 && east <= 22 ? 63 : 5)
    }
  }
  const radii = extractRadialBuildingRadii({ roofHeightM: 63, objectHeightM: 58, samples })
  assert.ok(Array.isArray(radii) && radii.length === 16)
  assert.ok(radii[0] < radii[4], `North edge (${radii[0]}m) should be tighter than East edge (${radii[4]}m)`)
  const ring = buildRadialFootprintRing({ lon: 114.183841, lat: 22.328941, radii })
  assert.equal(ring.length, 5)
  assert.deepEqual(ring[0], ring[4])
})

test('selection highlight: renders 3D extruded building volume when ground/roof heights are provided', () => {
  const added = []
  const viewer = {
    entities: { add: (s) => { added.push(s); return s }, remove() {} },
    scene: { requestRender() {} },
  }
  const Cesium = {
    Cesium3DTileFeature: class {},
    ClassificationType: { CESIUM_3D_TILE: 1, BOTH: 2 },
    PolygonHierarchy: class { constructor(pos) { this.pos = pos } },
    Cartesian3: { fromDegrees: (lon, lat, alt) => ({ lon, lat, alt }) },
    Color: { WHITE: {}, fromCssColorString: (hex) => ({ hex, withAlpha: (a) => ({ hex, a }) }) },
  }
  const hl = createSelectionHighlight({ getViewer: () => viewer, getCesium: () => Cesium })
  const ring = [[114.18, 22.32], [114.19, 22.32], [114.19, 22.33], [114.18, 22.32]]
  hl.apply({ picked: null, anchor: { x: 1, y: 2, z: 3 }, footprintRing: ring, groundHeightM: 5, roofHeightM: 65 })
  assert.equal(added.length, 4)
  assert.equal(added[0].polygon.height, 5)
  assert.equal(added[0].polygon.extrudedHeight, 65.6)
  assert.equal(added[1].polyline.clampToGround, false)
  assert.equal(added[2].point.disableDepthTestDistance, Number.POSITIVE_INFINITY)
})
