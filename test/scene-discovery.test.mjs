import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSceneTool } from '../src/host/tools/scene.js'
import { accountCatalog, resolveIonAsset } from '../src/host/tools/scene-discovery.js'
import { register } from 'node:module'

register(new URL('./helpers/react-stub-loader.mjs', import.meta.url))
const { openIonLayer } = await import('../src/client/scene/ion-layer.js')

test('configured place searches run before a viewer is needed and retain ambiguity and spatial scope', async () => {
  const scope = { mode: 'around', center: [114, 30], radius: 500 }
  const places = {
    async listProviders() { return [{ source: 'place:city', name: 'City', ready: true, scopes: ['around'] }] },
    async search(args) {
      assert.deepEqual(args, { query: '公园', provider: 'city', scope, language: 'zh' })
      return { provider: 'city', results: [{ name: '公园 A' }, { name: '公园 B' }] }
    },
  }
  const tool = createSceneTool(null, new Set(), places)
  const value = await tool.execute({ action: 'search', query: '公园', provider: 'city', scope })
  assert.equal(value.results.length, 2)
  assert.equal(value.crs, 'OGC:CRS84')
  assert.equal((await tool.execute({ action: 'search', query: '公园', scope })).provider, 'city')
  assert.equal((await tool.execute({ action: 'providers' })).providers[0].id, 'city')
})

test('ion selection enforces configured connections and stable aliases', async () => {
  const ready = id => ({ type: 'ion', id, name: id, enabled: true, configured: true })
  const rows = () => [ready('a'), ready('b')]
  await assert.rejects(resolveIonAsset({ asset: 'osm-buildings' }, rows), /choose_connection/)
  await assert.rejects(resolveIonAsset({ asset: 'osm-buildings', connection: 'missing' }, rows), /ion_unavailable/)
  const result = await resolveIonAsset({ asset: 'osm-buildings', connection: 'b' }, rows)
  assert.equal(result.assetId, 96188)
  assert.equal(result.connectionId, 'b')
  for (const token of ['photorealistic-3d', 'google-3d', '2275207']) {
    const preset = await resolveIonAsset({ asset: token, connection: 'b' }, rows)
    assert.equal(preset.assetId, 2275207)
    assert.doesNotMatch(preset.name, /google/i)
  }
})

test('parallel and repeated requests for the same asset retain one scene layer; failed requests can retry', async () => {
  const pending = new Map(), layers = []
  let count = 0, fail = true
  const add = async url => { count++; if (fail) throw new Error('offline'); const layer = { url, id: 'layer-1' }; layers.push(layer); return layer }
  const open = () => openIonLayer({ assetId: 96188, connectionId: 'ion' }, layers, pending, add)
  await assert.rejects(open(), /offline/)
  fail = false
  const [a, b] = await Promise.all([open(), open()])
  assert.equal(a.id, b.id)
  assert.equal((await open()).id, a.id)
  assert.equal(count, 2)
})

test('account catalog returns useful small pages, follows private cursors and separates listing permission from asset read rights', async () => {
  const lookup = async () => ({ id: 'work' })
  const rows = Array.from({ length: 10 }, (_, id) => ({ id: id + 1, type: '3DTILES', name: 'Layer ' + id }))
  const read = async (_, cursor) => cursor === 'page2' ? { items: [{ id: 11 }], nextPage: null } : { items: rows, nextPage: 'page2' }
  const request = (args) => accountCatalog(args, undefined, lookup, read)
  const first = await request({ connection: 'work' })
  assert.equal(first.assets.length, 8)
  const second = await request(first.next)
  assert.deepEqual(second.assets.map(row => row.id), [9, 10])
  const last = await request(second.next)
  assert.deepEqual(last.assets, [{ id: 11 }])
  assert.equal(last.next, null)
  await assert.rejects(accountCatalog({ connection: 'work' }, undefined, lookup, async () => { throw new Error('ion_asset_forbidden') }), /known 3D Tiles asset ID/)
})

test('headless place tools retain provider pagination, exact identity and credential diagnostics', async () => {
  let configured = false
  const calls = []
  const service = {
    async listProviders() { return [{ source: 'place:work', name: 'Work Amap', resolvePoi: true, scopes: ['address'], ready: configured }] },
    async search(request) {
      calls.push(request)
      if (!configured) throw Object.assign(new Error(), { code: 'key', provider: 'work', need: 'web_service_key' })
      return { provider: 'work', page: 1, total: null, nextPage: null, hasMore: false, pagination: 'limited', results: [{ name: '和平路', poiId: 'B001', level: '道路' }] }
    },
  }
  const tool = createSceneTool(null, new Set(), service)
  await assert.rejects(tool.execute({ action: 'search', scope: { mode: 'address' }, query: '武汉市和平路' }), /place_key.*Web Service API key/)
  await assert.rejects(tool.execute({ action: 'search', provider: 'work', poiId: 'B001' }), /place_key.*Web Service API key/)
  configured = true
  const page = await tool.execute({ action: 'search', poiId: 'B001' })
  assert.deepEqual(calls.at(-1), { poiId: 'B001', provider: 'work', language: 'en' })
  assert.equal(page.results[0].poiId, 'B001')
  assert.equal(page.total, null)
  assert.equal(page.nextPage, null)
  const request = { action: 'search', query: '菜市场', page: 2, pageSize: 10, region: '420105', provider: 'work' }
  await tool.execute(request)
  assert.deepEqual(calls.at(-1), { query: '菜市场', provider: 'work', page: 2, pageSize: 10, region: '420105', language: 'zh' })
  await assert.rejects(tool.execute({ ...request, pageSize: 26 }), /pageSize/)
  await assert.rejects(tool.execute({ ...request, poiId: 'Bad id!' }), /POI ID/)
})
