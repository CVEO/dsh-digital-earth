import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('./helpers/react-stub-loader.mjs', import.meta.url)

import { deriveTilesetLabel, formatLayerTooltip, layerSourceLocation } from '../src/client/scene/tileset-label.js'
const { LayersEntities } = await import('../src/client/ui/layers-entities.js')

function findElement(node, predicate) {
  if (!node) return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate)
      if (hit) return hit
    }
    return null
  }
  if (typeof node !== 'object') return null
  if (predicate(node)) return node
  return findElement(node.children ?? node.props?.children, predicate)
}

test('deriveTilesetLabel: strips tileset.json and uses meaningful folder or host', () => {
  assert.equal(
    deriveTilesetLabel({
      url: '/api/3dviewer/tiles/abc/tileset.json',
      source: { kind: 'local', path: 'D:\\data\\wuhan_campus\\tileset.json' },
    }),
    'wuhan_campus',
  )
  assert.equal(
    deriveTilesetLabel({
      url: '/api/3dviewer/tiles/def/tileset.json',
      source: { kind: 'local', path: 'D:\\projectA\\output\\tileset.json' },
    }),
    'projectA/output',
  )
  assert.equal(
    deriveTilesetLabel({
      url: 'https://cdn.example.com/city/%E6%AD%A6%E6%B1%89/tileset.json?token=secret123',
      source: { kind: 'remote', url: 'https://cdn.example.com/city/%E6%AD%A6%E6%B1%89/tileset.json?token=secret123' },
    }),
    '武汉',
  )
  assert.equal(
    deriveTilesetLabel({
      url: 'http://127.0.0.1:8080/tileset.json',
      source: { kind: 'remote', url: 'http://127.0.0.1:8080/tileset.json' },
    }),
    '127.0.0.1:8080',
  )
  assert.equal(
    deriveTilesetLabel({
      url: 'https://server-a.example.com/3dtiles/tileset.json',
      source: { kind: 'remote', url: 'https://server-a.example.com/3dtiles/tileset.json' },
    }),
    'server-a.example.com/3dtiles',
  )
})

test('deriveTilesetLabel: disambiguates colliding layers by expanding path/host or numbering', () => {
  assert.equal(
    deriveTilesetLabel({
      url: '/api/3dviewer/tiles/x/tileset.json',
      source: { kind: 'local', path: 'D:\\2026\\campus\\tileset.json' },
      existingLayers: [{ name: 'campus' }],
    }),
    '2026/campus',
  )
  assert.equal(
    deriveTilesetLabel({
      url: 'https://b.example.com/city/campus/tileset.json',
      source: { kind: 'remote', url: 'https://b.example.com/city/campus/tileset.json' },
      existingLayers: [{ name: 'campus' }, { name: 'city/campus' }],
    }),
    'b.example.com/campus',
  )
  assert.equal(
    deriveTilesetLabel({
      url: 'https://a.example.com/campus/tileset.json',
      source: { kind: 'remote', url: 'https://a.example.com/campus/tileset.json' },
      existingLayers: [{ name: 'campus' }, { name: 'a.example.com/campus' }],
    }),
    'campus (2)',
  )
})

test('deriveTilesetLabel: preserves explicit custom names but upgrades bare tileset.json', () => {
  assert.equal(
    deriveTilesetLabel({
      url: 'https://ion.cesium.com/assets/96188/tileset.json',
      name: 'Cesium OSM Buildings',
      source: { kind: 'remote', url: 'https://ion.cesium.com/assets/96188/tileset.json' },
    }),
    'Cesium OSM Buildings',
  )
  assert.equal(
    deriveTilesetLabel({
      url: 'https://cdn.example.com/shanghai_cbd/tileset.json',
      name: 'tileset.json',
      source: { kind: 'remote', url: 'https://cdn.example.com/shanghai_cbd/tileset.json' },
    }),
    'shanghai_cbd',
  )
})

test('layerSourceLocation & formatLayerTooltip: expose full redacted URL or local path', () => {
  assert.deepEqual(
    layerSourceLocation({
      url: 'https://user:pass@cdn.example.com/city/tileset.json?token=xyz',
      source: { kind: 'remote', url: 'https://user:pass@cdn.example.com/city/tileset.json?token=xyz' },
    }),
    { path: '', url: 'https://cdn.example.com/city/tileset.json' },
  )
  assert.deepEqual(
    layerSourceLocation({
      url: '/api/3dviewer/tiles/abc/tileset.json',
      source: { kind: 'local', path: 'D:\\data\\city\\tileset.json' },
    }),
    { path: 'D:\\data\\city\\tileset.json', url: '' },
  )
  assert.equal(
    formatLayerTooltip({ name: 'city', url: 'https://cdn.example.com/city/tileset.json' }, '建筑高程着色'),
    'city — 建筑高程着色\nhttps://cdn.example.com/city/tileset.json',
  )
  assert.equal(
    formatLayerTooltip({ name: 'city', path: 'D:\\data\\city\\tileset.json' }),
    'city\nD:\\data\\city\\tileset.json',
  )
})

test('LayersEntities: 3D content row tooltip includes full URL/path', () => {
  const tree = LayersEntities({
    t: (key) => key,
    layers: [
      {
        id: 'l1',
        name: 'wuhan_campus',
        visible: true,
        kind: 'mesh',
        url: 'https://cdn.example.com/datasets/wuhan_campus/tileset.json',
        path: '',
      },
    ],
    shaderActive: [],
    agentOverlays: [],
    overlayDetails: {},
    overlayExtrusions: {},
    onFlyLayer: () => {},
    onToggleLayer: () => {},
    onRemoveLayer: () => {},
    onEditLayerShader: () => {},
  })
  const row = findElement(tree, (el) => el.props?.id === 'layer-l1')
  assert.ok(row, 'expected LayerRow for l1')
  assert.equal(
    row.props.title,
    'wuhan_campus\nhttps://cdn.example.com/datasets/wuhan_campus/tileset.json',
  )
})
