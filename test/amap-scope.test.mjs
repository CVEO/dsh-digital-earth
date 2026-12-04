import assert from 'node:assert/strict'
import test from 'node:test'
import { scopedAmapRequest } from '../src/host/amap-scope.js'
import { amapResults } from '../src/host/place-search.js'

const provider = { type: 'amap', id: 'custom', url: 'https://example.org/maps/v3/place/text' }
const request = scope => scopedAmapRequest(provider, 'park', scope, 'fixture', 8, amapResults)

test('scoped search translates the query geometry and the response exactly once', () => {
  const center = [116.4, 39.9]
  const around = request({ mode: 'around', center })
  assert.equal(around.url.pathname, '/maps/v5/place/around')
  assert.equal(around.url.searchParams.get('radius'), '1000')
  const location = around.url.searchParams.get('location')
  assert.notEqual(location, '116.400000,39.900000')
  const [row] = around.parse({ status: 1, pois: [{ location, name: 'Park' }] })
  assert.ok(Math.abs(row.lon - center[0]) < 0.00002 && Math.abs(row.lat - center[1]) < 0.00002)
  const ring = request({ mode: 'polygon', ring: [center, [116.41, 39.91], [116.42, 39.9]] })
    .url.searchParams.get('polygon').split('|')
  assert.equal(ring.length, 4)
  assert.equal(ring[0], ring.at(-1))
  assert.throws(() => request({ mode: 'around', center, radius: -1 }), /input/)
  assert.throws(() => request({ mode: 'polygon', ring: [center, center, center] }), /input/)
})

test('suggestions can have no coordinates, districts yield a point, upstream quotas remain visible', () => {
  const tips = request({ mode: 'tips' }).parse
  assert.deepEqual(tips({ status: 1, tips: [{ name: 'Park', location: [] }] }), [{ name: 'Park', detail: '' }])
  assert.throws(() => tips({ status: 0, info: 'QUOTA' }), /rate/)
  const districts = request({ mode: 'district' }).parse
  assert.equal(districts({ status: 1, districts: [{ name: 'City', center: '116.4,39.9' }] })[0].name, 'City')
})
