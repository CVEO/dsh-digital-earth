import assert from 'node:assert/strict'
import test from 'node:test'
import { extractMaskPolygons } from '../src/client/scene/mask-contour.js'
import { ringCrossesItself } from '../src/client/scene/vision-geometry.js'

test('extractMaskPolygons traces L-shaped binary mask into non-self-intersecting concave polygon', () => {
  const w = 100
  const h = 100
  const mask = new Uint8Array(w * h)
  // L-shaped roof footprint
  for (let y = 15; y < 80; y += 1) {
    for (let x = 20; x < 45; x += 1) mask[y * w + x] = 1
  }
  for (let y = 55; y < 80; y += 1) {
    for (let x = 45; x < 85; x += 1) mask[y * w + x] = 1
  }
  // Tiny 2x2 noise dot that must be ignored
  mask[5 * w + 5] = 1
  mask[5 * w + 6] = 1
  mask[6 * w + 5] = 1
  mask[6 * w + 6] = 1

  const polys = extractMaskPolygons(mask, w, h, { minPixels: 16, maxVertices: 36, normalize: true })
  assert.equal(polys.length, 1)
  const poly = polys[0].polygon
  assert.ok(poly.length >= 6 && poly.length <= 36, `expected concave L-shape >= 6 vertices, got ${poly.length}`)
  assert.equal(ringCrossesItself(poly), false)
  for (const [x, y] of poly) {
    assert.ok(Number.isInteger(x) && x >= 0 && x <= 1000)
    assert.ok(Number.isInteger(y) && y >= 0 && y <= 1000)
  }
})

test('extractMaskPolygons supports pixel-space output when normalize=false', () => {
  const w = 40
  const h = 40
  const mask = new Uint8Array(w * h)
  for (let y = 8; y < 28; y += 1) {
    for (let x = 10; x < 30; x += 1) mask[y * w + x] = 1
  }
  const polys = extractMaskPolygons(mask, w, h, { minPixels: 8, normalize: false })
  assert.equal(polys.length, 1)
  const xs = polys[0].polygon.map(([x]) => x)
  const ys = polys[0].polygon.map(([, y]) => y)
  assert.ok(Math.min(...xs) >= 10 && Math.max(...xs) <= 31)
  assert.ok(Math.min(...ys) >= 8 && Math.max(...ys) <= 29)
})
