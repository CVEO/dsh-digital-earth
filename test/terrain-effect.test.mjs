import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSceneSnapshot } from '../src/client/scene-store.js'
import { terrainEffectCommand, terrainEffectSupported } from '../src/client/shader/terrain-effect.js'
import { normalizeShaderRequest } from '../src/host/tools/shader.js'
import { applyTone, normalizeTone } from '../src/client/scene/imagery-tone.js'

test('legacy mixed model stacks retain order and the independent terrain effect round-trips', () => {
  const terrainEffect = { surface: 'terrain', action: 'apply', preset: 'contour', interval: 8, opacity: 0.25 }
  const snap = normalizeSceneSnapshot({ v: 1, terrainEffect, shaders: [
    { layer: 'buildings', preset: ['water', 'contour', 'scan'], params: { interval: 12, speed: 3 } },
    { layer: 'roof', preset: 'contour' },
  ] })
  assert.deepEqual(snap.terrainEffect, terrainEffect)
  assert.deepEqual(snap.shaders, [{ layer: 'buildings', preset: ['water', 'scan'], params: { speed: 3 } }])
  assert.throws(() => normalizeShaderRequest({ action: 'apply', surface: 'model', preset: 'contour' }))
  assert.deepEqual(normalizeShaderRequest(terrainEffect).args, terrainEffect)
})

test('terrain material replacement respects external ownership, capability and independent imagery settings', () => {
  const C = { Material: { fromType: () => ({ uniforms: {}, destroy() { this.destroyed = true } }) },
    Color: { WHITE: { withAlpha: alpha => ({ alpha }) } } }
  const original = {}, globe = { material: original }
  const viewer = { terrainProvider: {}, scene: { globe, requestRender() {} } }
  const owner = { current: null }
  const run = args => terrainEffectCommand(C, viewer, owner, { surface: 'terrain', ...args })
  assert.equal(terrainEffectSupported(C, {}, 'slope'), false)
  assert.equal(terrainEffectSupported(C, {}, 'contour'), true)
  run({ action: 'apply', preset: 'contour', interval: 12 })
  const applied = globe.material
  assert.equal(applied.uniforms.spacing, 12)
  assert.throws(() => run({ action: 'apply', preset: 'slope' }))
  assert.equal(globe.material, applied)
  run({ action: 'reset' })
  assert.equal(globe.material, original)
  assert.equal(applied.destroyed, true)
  run({ action: 'apply', preset: 'contour' })
  const external = globe.material = {}
  run({ action: 'reset' })
  assert.equal(globe.material, external)
  const layer = {}
  applyTone(layer, normalizeTone({ brightness: 1.3, contrast: -2, saturation: 'bad' }))
  assert.deepEqual(layer, { brightness: 1.3, contrast: 1, saturation: 1 })
})

test('terrain ramp presets use pure-GLSL materials without sampler2D texture units', () => {
  class FakeMaterial {
    constructor({ fabric }) {
      this.fabric = fabric
      this.uniforms = { ...fabric.uniforms }
    }
    destroy() { this.destroyed = true }
  }
  const C = { Material: FakeMaterial, Color: { WHITE: { withAlpha: alpha => ({ alpha }) } } }
  const globe = { material: undefined }
  const viewer = { terrainProvider: { hasVertexNormals: true }, scene: { globe, requestRender() {} } }
  const owner = { current: null }
  for (const preset of ['elevation', 'slope', 'aspect', 'hillshade']) {
    const extra = preset === 'elevation' ? { min_height: 100, max_height: 500 } : {}
    terrainEffectCommand(C, viewer, owner, { surface: 'terrain', action: 'apply', preset, ...extra })
    assert.equal('image' in globe.material.uniforms, false, `${preset} must not bind a texture image uniform`)
    assert.doesNotMatch(globe.material.fabric.source, /sampler2D/)
  }
})
