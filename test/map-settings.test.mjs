import test from 'node:test'
import assert from 'node:assert/strict'
import { createCatalogWriter, saveMapSettings, withSurface } from '../src/client/scene/catalog-state.js'
import { normalizeSceneSnapshot } from '../src/client/scene-store.js'
import { normalizeConfig } from '../src/host/sources.js'
import { mapSourceChanged } from '../src/client/scene/catalog-state.js'
import { tiandituLabelSource } from '../src/shared/map-sources.js'
import { normalizePlaceConfig } from '../src/host/provider-store.js'
import { register } from 'node:module'
register('./helpers/react-stub-loader.mjs', import.meta.url)
const { rememberMapCredit, trackMapCredits } = await import('../src/client/scene/map-credits.js')

const imagery = ['day', 'night'].map(id => ({ id, name: id, url: 'https://example.com/' + id }))
const catalog = () => ({ imagery, terrain: [], settings: { imagery: 'day', terrain: null } })

test('regional recommendations, offline setup and explicit session selections stay independent', () => {
  for (const [region, expected] of [['cn','tianditu-imagery-labels'], ['global','esri-world-imagery'], ['','esri-world-imagery']]) {
    const config = normalizeConfig({ settings: { region } })
    assert.equal(config.settings.imagery, expected)
    assert.equal(config.settings.terrain, null)
    assert.equal(withSurface(config, { imagery: null }).settings.imagery, null)
    for (const id of ['esri-world-imagery', 'esri-world-topo', 'esri-world-street']) {
      const row = config.imagery.find(item => item.id === id)
      assert.ok(row?.url.startsWith('https://'))
      assert.ok(!row.connectionId)
    }
    const restored = withSurface(config, { imagery: 'esri-world-imagery' })
    assert.equal(restored.settings.imagery, 'esri-world-imagery')
    assert.equal(restored.imagery.find(row => row.id === restored.settings.imagery).tilingScheme, 'geographic')
  }
})

test('Tianditu basemap choices request only their own annotation tiles and restore legacy preferences', () => {
  for (const [kind, tile, annotation] of [['imagery', 'img', 'cia'], ['vector', 'vec', 'cva']]) {
    const oldId = 'tianditu-' + kind
    for (const enabled of [true, false]) {
      const oldRow = { ...normalizeConfig({}).imagery.find(row => row.id === oldId + '-labels'), id: oldId }
      oldRow.name = oldRow.name.split('（')[0]
      const config = normalizeConfig({ imagery: [oldRow], settings: { imagery: oldId, tiandituLabels: enabled } })
      const expected = oldId + (enabled ? '-labels' : '-plain')
      assert.equal(config.settings.imagery, expected)
      assert.equal(withSurface(config, { imagery: oldId }).settings.imagery, expected)
      assert.deepEqual(normalizeConfig(config), config)
      for (const suffix of ['labels', 'plain']) {
        const row = config.imagery.find(item => item.id === oldId + '-' + suffix)
        assert.ok(row.url.includes('T=' + tile + '_w'))
        assert.ok(row.name.endsWith(suffix === 'labels' ? '（有注记）' : '（无注记）'))
        const overlay = tiandituLabelSource(row, enabled)
        if (suffix === 'plain') assert.equal(overlay, null)
        else assert.ok(overlay.url.includes('T=' + annotation + '_w'))
      }
    }
  }
})

test('retired Esri connection and satellite migrate to anonymous XYZ, preserving custom endpoints and region ordering', () => {
  const retired = { id: 'esri-satellite', name: 'World Imagery', type: 'arcgis', connectionId: 'esri',
    url: 'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/' }
  const old = { selected: 'esri', providers: [{ id: 'esri', type: 'esri', enabled: true, url: retired.url }] }
  assert.equal(normalizePlaceConfig(old).providers.some(row => row.id === 'esri'), false)
  assert.equal(normalizePlaceConfig(old).selected, '')
  for (const region of ['cn', 'global']) {
    const config = normalizeConfig({ imagery: [retired], settings: { imagery: retired.id, region } })
    assert.equal(config.settings.imagery, 'esri-world-imagery')
    assert.equal(config.imagery.some(row => row.id === retired.id || row.url === retired.url), false)
    assert.equal(config.imagery.filter(row => row.id === 'esri-world-imagery').length, 1)
    assert.equal(config.imagery[0].id, region === 'cn' ? 'tianditu-imagery-labels' : 'esri-world-imagery')
    assert.equal(config.imagery.at(-1).id, 'natural-earth')
    assert.equal(config.terrain[0].id, region === 'cn' ? 'tianditu-terrain' : 'arcgis-world-elevation')
    assert.deepEqual(normalizeConfig(config), config)
    assert.equal(withSurface(config, { imagery: retired.id }).settings.imagery, 'esri-world-imagery')
  }
  const custom = { ...retired, url: 'https://example.org/MapServer' }
  const config = normalizeConfig({ imagery: [custom], settings: { imagery: retired.id } })
  assert.equal(config.settings.imagery, custom.id)
  assert.equal(config.imagery.find(row => row.id === custom.id).url, custom.url)
})

test('map approvals follow rendered layers into the credit display and react to edits', () => {
  const raw = { ...imagery[0], type: 'xyz', credit: 'Survey', approvalNumber: 'Edition <2>', creditUrl: 'https://example.org/', coordinateReference: 'CGCS2000' }
  const row = normalizeConfig({ imagery: [raw] }).imagery[0]
  assert.equal(row.coordinateReference, 'CGCS2000')
  assert.equal(mapSourceChanged(row, { ...row, approvalNumber: 'Edition 3' }), true)
  assert.equal(mapSourceChanged(row, { ...row, creditUrl: '' }), true)
  const C = { Credit: class { constructor(html) { this.html = html } } }
  const layer = { show: true, alpha: 1, imageryProvider: rememberMapCredit(C, {}, row) }
  const visible = new Set()
  let render
  trackMapCredits({ creditDisplay: { addStaticCredit: c => visible.add(c), removeStaticCredit: c => visible.delete(c) },
    scene: { preUpdate: { addEventListener: fn => { render = fn } }, imageryLayers: { length: 1, get: () => layer } } })
  render()
  assert.match([...visible][0].html, /Edition &lt;2&gt;/)
  layer.show = false
  render()
  assert.equal(visible.size, 0)
})

test('new-scene defaults and session choices survive saves, concurrent map interactions and failed writes', async () => {
  const base = { current: { config: catalog() } }
  const scene = { current: withSurface(catalog(), { imagery: 'night', terrain: null }) }
  let finish
  const commit = createCatalogWriter({ base, scene, setScene: () => {}, onError: () => {},
    persist: config => new Promise((resolve, reject) => { finish = ok => ok ? resolve(config) : reject(new Error('offline')) }) })
  const saving = commit(scene.current)
  await Promise.resolve()
  assert.equal(base.current.config.settings.imagery, 'day')
  scene.current = withSurface(scene.current, { imagery: null, terrain: null })
  finish(true)
  assert.equal(await saving, true)
  assert.equal(scene.current.settings.imagery, null)
  const failed = commit(scene.current, { imagery: 'night', terrain: null })
  await Promise.resolve()
  finish(false)
  assert.equal(await failed, false)
  assert.equal(base.current.config.settings.imagery, 'day')
  assert.equal(scene.current.settings.imagery, null)
})

test('changing a new scene default in Settings does not reload the current active imagery', async () => {
  const base = { current: { config: catalog() } }
  const scene = { current: catalog() }
  const commit = createCatalogWriter({ base, scene, setScene: () => {}, persist: async x => x, onError: assert.fail })
  const refreshed = []
  const save = draft => saveMapSettings(draft, { scene, commit: (next, notify, defaults) => commit(next, defaults), onClose: () => {}, setQuality: () => {},
    applyDepth: () => {}, applyImagery: id => refreshed.push(id), applyTerrain: assert.fail })
  await save(withSurface(catalog(), { imagery: 'night', terrain: null }))
  assert.equal(base.current.config.settings.imagery, 'night')
  assert.equal(scene.current.settings.imagery, 'day')
  assert.deepEqual(refreshed, [])
  await save({ ...base.current.config, imagery: [imagery[1]] })
  assert.deepEqual(refreshed, ['night'])
})

test('older snapshots inherit defaults, sessions can explicitly disable imagery and former Google opt-in is retired', () => {
  assert.equal(normalizeSceneSnapshot({ v: 1 }).surface, undefined)
  assert.deepEqual(normalizeSceneSnapshot({ v: 1, surface: { imagery: null, terrain: 'elevation' } }).surface,
    { imagery: null, terrain: 'elevation' })
  assert.equal(normalizeSceneSnapshot({ v: 1, surface: { terrain: 1 } }).surface, undefined)
  const settings = normalizeConfig({ settings: { imagery: null, terrain: null, autoLoadGlobal3d: true } }).settings
  assert.equal(settings.imagery, null)
  assert.equal(settings.terrain, null)
  assert.equal(Object.hasOwn(settings, 'autoLoadGlobal3d'), false)
})
