import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeSeamCandidates } from '../src/client/scene/instance-seam-merge.js'

const source = {
  lonLat: (x, y) => ({ lon: 114.3 + x * 1e-5, lat: 30.5 - y * 1e-5 }),
}

function makeCand({ id, classKey = 'building', windowId, pixels, clipped }) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const [x, y] of pixels) {
    left = Math.min(left, x); right = Math.max(right, x)
    top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  const ring = pixels.map(([x, y]) => [114.3 + x * 1e-5, 30.5 - y * 1e-5])
  return {
    id,
    classKey,
    windowId,
    pixels,
    bbox: { left, top, right, bottom, width: right - left, height: bottom - top },
    areaPx: (right - left) * (bottom - top),
    ring,
    centroid: { lon: 114.3 + (left + right) * 0.5e-5, lat: 30.5 - (top + bottom) * 0.5e-5 },
    clipped,
  }
}

test('mergeSeamCandidates unifies adjacent clipped same-class fragments across a tile seam', () => {
  const kept = []
  const leftHalf = makeCand({
    windowId: 'w1',
    clipped: true,
    pixels: [[60, 20], [100, 20], [100, 70], [60, 70]],
  })
  const rightHalf = makeCand({
    windowId: 'w2',
    clipped: true,
    pixels: [[100, 20], [140, 20], [140, 70], [100, 70]],
  })
  assert.equal(mergeSeamCandidates(kept, leftHalf, { source }), 'kept')
  assert.equal(mergeSeamCandidates(kept, rightHalf, { source }), 'merged')
  assert.equal(kept.length, 1)
  assert.equal(kept[0].clipped, false)
  assert.ok(kept[0].bbox.left <= 62 && kept[0].bbox.right >= 138)
})

test('mergeSeamCandidates keeps separate buildings and distinct classes unmerged', () => {
  const kept = []
  const b1 = makeCand({ windowId: 'w1', classKey: 'building', clipped: true, pixels: [[10, 20], [50, 20], [50, 60], [10, 60]] })
  const b2 = makeCand({ windowId: 'w2', classKey: 'building', clipped: true, pixels: [[75, 20], [110, 20], [110, 60], [75, 60]] })
  const veg = makeCand({ windowId: 'w2', classKey: 'vegetation', clipped: true, pixels: [[50, 20], [90, 20], [90, 60], [50, 60]] })

  assert.equal(mergeSeamCandidates(kept, b1, { source }), 'kept')
  assert.equal(mergeSeamCandidates(kept, b2, { source }), 'kept')
  assert.equal(mergeSeamCandidates(kept, veg, { source }), 'kept')
  assert.equal(kept.length, 3)
})
