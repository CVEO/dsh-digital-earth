import { test } from 'node:test'
import assert from 'node:assert/strict'
import Cesium from '../vendor/cesium/index.cjs'
import { profileRoute } from '../src/client/analysis/profile-route.js'
import { sampleProfileEntries } from '../src/client/analysis/math.js'

test('profiles preserve bends, mileage and the aligned hover position', async () => {
  const route = profileRoute(Cesium, [[0, 0], [0, 1], [0, 1], [1, 1]])
  assert.equal(route.breaks.length, 1)
  assert.ok(route.surfaceDistance > 220000 && route.surfaceDistance < 225000)
  const bend = route.interpolateUsingFraction(route.breaks[0], new Cesium.Cartographic())
  assert.ok(Math.abs(bend.longitude) < 1e-9)
  assert.ok(Math.abs(Cesium.Math.toDegrees(bend.latitude) - 1) < 1e-7)
  const sampled = await sampleProfileEntries({ Cesium, geodesic: route, length: route.surfaceDistance, baseSamples: 4,
    maxPoints: 5, heightMode: 'terrain', sampler: { sampleMany: async probes => ({ values: probes.map(() => ({ height: 10 })) }) } })
  assert.equal(sampled.entries.length, 5)
  assert.ok(sampled.entries.some(entry => entry.fraction === route.breaks[0]))
  assert.throws(() => profileRoute(Cesium, [[0, 0], [0, 0]]), /zero_length/)
})
