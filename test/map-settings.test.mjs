import test from 'node:test'
import assert from 'node:assert/strict'
import { createCatalogWriter, saveMapSettings, withSurface } from '../src/client/scene/catalog-state.js'
import { normalizeSceneSnapshot } from '../src/client/scene-store.js'
import { normalizeConfig } from '../src/host/sources.js'

const imagery = ['day', 'night'].map(id => ({ id, name: id, url: 'https://example.com/' + id }))
const catalog = () => ({ imagery, terrain: [], settings: { imagery: 'day', terrain: null } })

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
