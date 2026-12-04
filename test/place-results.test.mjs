import test from 'node:test'
import assert from 'node:assert/strict'
import { placeScope, canLocate, mergePlacePage } from '../src/client/ui/place-results.js'
import { flyToPlace3D } from '../src/client/scene/fly-target.js'

test('pagination preserves homonyms and removes repeated POI IDs between pages', () => {
  const a = { name: '人民公园', poiId: 'A' }, b = { name: '人民公园', poiId: 'B' }, c = { name: '图书馆', poiId: 'C' }
  const first = mergePlacePage(null, { results: [a, b], nextPage: 2, total: null }, { page: 1 }, false)
  const second = mergePlacePage(first, { results: [b, c], nextPage: 3, total: null }, { page: 2 }, true)
  const exhausted = mergePlacePage(second, { results: [] }, { page: 3 }, true)
  assert.deepEqual(exhausted.rows, [a, b, c])
  assert.equal(exhausted.nextPage, null)
  assert.equal(exhausted.total, null)
  assert.equal(exhausted.totalPages, null)
  const known = mergePlacePage(null, { results: [a], total: 35, page: 2, pageSize: 10, pagination: 'pages' }, {}, false)
  assert.equal(known.totalPages, 4)
  assert.equal(known.pageNumber, 2)
  const capped = mergePlacePage(null, { results: [a], total: 2500, maxResults: 200, pageSize: 8, pagination: 'pages' }, {}, false)
  assert.equal(capped.totalPages, 25)
  const filtered = mergePlacePage(second, { results: [], page: 3, nextPage: 4 }, { page: 3 }, true)
  assert.deepEqual(filtered.rows, second.rows)
  assert.equal(filtered.nextPage, 4)
  assert.equal(mergePlacePage(null, { results: [a], total: 35, pageSize: 10, pagination: 'limited' }, {}, false).totalPages, null)
  assert.equal(mergePlacePage(null, { results: [a], pagination: 'limited' }, {}, false).limited, true)
})

test('search scopes require ground geometry and do not accept a screen/object selection', () => {
  assert.equal(placeScope('around', { kind: 'point', lon: null, lat: null }), null)
  assert.deepEqual(placeScope('around', { kind: 'point', lon: 114.2, lat: 30.4 }), { mode: 'around', center: [114.2, 30.4], radius: 1000 })
  const ring = [[113, 30, 8], [114, 30, 9], [114, 31, 20]]
  assert.equal(placeScope('polygon', { kind: 'screen', ring }), null)
  assert.deepEqual(placeScope('polygon', { kind: 'rect', ring }), { mode: 'polygon', ring: [[113, 30], [114, 30], [114, 31]] })
})

test('null coordinates never move the camera to Null Island', () => {
  const viewer = { camera: { flyTo: assert.fail } }
  assert.equal(canLocate({ lon: null, lat: null }), false)
  assert.equal(flyToPlace3D(viewer, {}, { lon: null, lat: null }), false)
  assert.equal(canLocate({ bbox: { west: 0, east: 1, south: 0, north: 1 } }), true)
  assert.equal(canLocate({ lon: 0, lat: 0 }), true)
})
