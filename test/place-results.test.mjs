import test from 'node:test'
import assert from 'node:assert/strict'
import { placeScope, canLocate, placePage, placePageRows } from '../src/client/ui/place-results.js'
import { flyToPlace3D } from '../src/client/scene/fly-target.js'

test('provider pages replace results and enhanced pages filter by source before slicing', () => {
  const a = { name: '人民公园', poiId: 'A', source: { id: 'amap' } }
  const b = { name: '人民公园', poiId: 'B', source: { id: 'wikidata' } }
  const c = { name: '图书馆', poiId: 'C', source: { id: 'amap' } }
  const native = placePage({ results: [b, c], page: 2, nextPage: 3, total: 35, pageSize: 10, pagination: 'pages' }, { page: 2 })
  assert.deepEqual(placePageRows(native, '', 1), { rows: [b, c], number: 2, pages: 4, total: 35, prev: 1, next: 3 })
  const capped = placePage({ results: [a], total: 2500, maxResults: 200, pageSize: 8, pagination: 'pages' }, {})
  assert.equal(capped.totalPages, 25)
  const mixed = placePage({ results: [a], candidates: [a, b, c, a], pageSize: 1 }, {})
  assert.deepEqual(placePageRows(mixed, '', 2), { rows: [b], number: 2, pages: 3, total: 3, prev: 1, next: 3 })
  assert.deepEqual(placePageRows(mixed, 'amap', 2), { rows: [c], number: 2, pages: 2, total: 2, prev: 1, next: null })
  assert.deepEqual(placePageRows(mixed, 'wikidata', 4).rows, [b])
  assert.equal(placePage({ results: [a], pagination: 'limited' }, {}).limited, true)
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
