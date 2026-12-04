import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveAnalysisTarget, heightSourceOptions } from '../src/client/analysis/source-policy.js'

test('global ion layers, including restored layers, are available by ID in the panel and analysis commands', () => {
  const layers = [2275207, 96188].map(id => ({
    id: String(id), source: { type: 'ion', assetId: id }, visible: true, usage: 'visualization_only',
  }))
  assert.deepEqual(heightSourceOptions(layers, key => key).map(([id]) => id), ['2275207', '96188', 'terrain'])
  for (const layer of layers) {
    assert.equal(resolveAnalysisTarget({ operation: 'profile', layers, args: { layer: layer.id },
      findLayer: id => layers.find(row => row.id === id) }).layer, layer)
  }
})
