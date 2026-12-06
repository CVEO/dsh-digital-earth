import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { selectSceneLayer, selectedFeatureRef } from '../src/client/scene/select-layer.js'
import { createPlaceService } from '../src/host/place-search.js'
import { normalizeConfig } from '../src/host/sources.js'
import { mountOptionalSelect } from '../src/host/tools/optional-select.js'
import { createSelectTool } from '../src/host/tools/select.js'

const point = (name, x, y, height = 1) => ({
  type: 'Feature', properties: { name, height }, geometry: { type: 'Point', coordinates: [x, y] },
})
const collection = (...features) => ({ type: 'FeatureCollection', features })

test('optional select is off by default and its saved toggle registers and disposes the tool', async () => {
  const tools = new Map()
  let cleanup
  const scope = {
    effect(run) { cleanup = run() },
    tools: {
      register(tool) {
        assert.ok(!tools.has(tool.name))
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
  }
  const ctx = { inject(names, run) { assert.deepEqual(names, ['tools']); run(scope) } }
  const saved = (enabled) => normalizeConfig({ settings: { agentSelect: enabled } })
  let resolveInitial
  const read = () => new Promise((resolve) => { resolveInitial = resolve })
  const onSaved = mountOptionalSelect(ctx, {}, read)
  assert.equal(normalizeConfig({}).settings.agentSelect, false)
  assert.equal(tools.size, 0)
  onSaved(saved(true))
  const tool = tools.get('earth_select')
  onSaved(saved(true))
  assert.equal(tools.get('earth_select'), tool)
  resolveInitial(saved(false))
  await Promise.resolve()
  assert.equal(tools.get('earth_select'), tool)
  onSaved(saved(false))
  assert.equal(tools.size, 0)
  await assert.rejects(tool.execute({ source: 'scene' }), /select_disabled/)
  onSaved(saved(true))
  cleanup()
  assert.equal(tools.size, 0)
})

test('scene select discovers layers and resolves the same feature reference as a rendered vector', () => {
  const feature = point('Historic library', 2, 48)
  feature.properties.feature_id = 'lib-1'
  const command = { caption: 'Places', origin: 'import', geojson: collection(feature, point('Archive', 3, 49, 2)) }
  const state = { drawCommands: [command], measureCommands: [], entityGroups: new WeakMap() }
  const layers = selectSceneLayer(state, { source: 'scene', limit: 5 })
  const ref = selectedFeatureRef({ command, feature })
  assert.equal(layers.results[0].source, ref.source)
  const found = selectSceneLayer(state, { ...ref, geometry: true, limit: 1 })
  assert.equal(found.results[0].name, 'Historic library')
  assert.deepEqual(found.results[0].geometry, feature.geometry)
  assert.deepEqual(selectSceneLayer(state, { source: ref.source, field: 'height', equals: 2, limit: 4 })
    .results.map(({ name }) => name), ['Archive'])
  assert.equal(selectSceneLayer(state, { source: ref.source, limit: 1 }).truncated, true)
  assert.deepEqual(selectSceneLayer(state, { source: ref.source, offset: 1, limit: 1 })
    .results.map(({ name }) => name), ['Archive'])
})

test('local GeoJSON lookup is allowlisted and tests geometry rather than just the envelope', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'earth-select-test-'))
  try {
    const source = join(directory, 'fixture.geojson')
    const outer = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
    const hole = [[4, 4], [4, 6], [6, 6], [6, 4], [4, 4]]
    const polygon = { type: 'Feature', properties: { name: 'Courtyard' }, geometry: { type: 'Polygon', coordinates: [outer, hole] } }
    const crossing = { type: 'Feature', properties: { name: 'Road' }, geometry: { type: 'LineString', coordinates: [[0, 5], [10, 5]] } }
    await writeFile(source, JSON.stringify(collection(polygon, crossing, point('Outside', 8, 8))))
    const denied = createSelectTool({ allowedDirs: new Set() }, () => true)
    await assert.rejects(denied.execute({ source }), /access_denied/)
    const tool = createSelectTool({ allowedDirs: new Set([directory]) }, () => true)
    const found = await tool.execute({ source, bbox: [4.5, 4.5, 5.5, 5.5] })
    assert.deepEqual(found.results.map(({ name }) => name), ['Road'])
    const outerBox = await tool.execute({ source, bbox: [1, 1, 2, 2] })
    assert.deepEqual(outerBox.results.map(({ name }) => name), ['Courtyard'])
    await assert.rejects(tool.execute({ source, geometry: true }), /exact vector ID/)
    const staleId = found.results[0].id
    await writeFile(source, JSON.stringify(collection(crossing, polygon)))
    assert.deepEqual((await tool.execute({ source, id: staleId })).results, [])
  } finally {
    await rm(join(directory, 'fixture.geojson'), { force: true })
    await rmdir(directory)
  }
})

test('select uses the configured place service, reports source CRS, and returns bounded summaries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'earth-select-place-test-'))
  const keyFile = join(directory, 'places.json')
  try {
    const providerKey = 'fixtureProviderKey'
    await writeFile(keyFile, JSON.stringify({
      version: 4, selected: 'custom-amap',
      providers: [{ id: 'custom-amap', name: 'Test geocoder', type: 'amap', enabled: true, key: providerKey }],
    }))
    let requests = 0
    const service = createPlaceService({
      keyFile, env: {},
      fetchImpl: async (url) => {
        requests += 1
        assert.equal(url.searchParams.get('key'), providerKey)
        assert.equal(url.searchParams.get('keywords'), 'Library')
        return { ok: true, async json() { return { status: '1', pois: [
          { name: 'Library', location: '116,40' },
          { name: 'Library Annex', location: '117,41' },
        ] } } }
      },
    })
    await service.search({ query: 'Library', provider: 'custom-amap', language: 'en' })
    const tool = createSelectTool({ searchPlaces: service.search, listPlaces: service.listProviders }, () => true)
    const result = await tool.execute({ source: 'place:custom-amap', name: 'Library', limit: 1 })
    assert.equal(requests, 2, 'each Amap lookup uses the configured credentials without cross-request caching')
    assert.equal(result.source, 'place:custom-amap')
    assert.equal(result.crs, 'OGC:CRS84')
    assert.equal(result.truncated, true)
    assert.ok(Math.abs(result.results[0].center[0] - 115.99388) < 1e-4)
    assert.ok(Math.abs(result.results[0].center[1] - 39.998805) < 1e-4)
    assert.ok(!JSON.stringify(result).includes(providerKey))
    assert.ok((await tool.execute({ source: 'places' })).results.some(({ source, ready }) => source === 'place:custom-amap' && ready))
    await assert.rejects(tool.execute({ source: 'place:custom-amap', name: 'Library', bbox: [1, 2, 3, 4] }), /name search only/)
  } finally {
    await rm(keyFile, { force: true })
    await rmdir(directory)
  }
})
