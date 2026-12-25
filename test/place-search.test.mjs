import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DEFAULT_ENABLED, fetchConnection, resolveConnection, listMapConnections, getMapCatalog, saveMapCatalog, amapResults, createPlaceHandler, createPlaceService, normalizePlaceConfig, osmResults, photonResults, tiandituResults, validateProviders } from '../src/host/place-search.js'
import { placeBounds } from '../src/client/scene/fly-target.js'

const ok = { status: { infocode: 1000 } }
const area = { name: '武汉市', lonlat: '114.3,30.6', bound: '113.7,29.9,115.1,31.4' }
const osm = { name: 'Wuhan', lon: '114.3', lat: '30.6', boundingbox: ['29.9', '31.4', '113.7', '115.1'] }
const amap = { status: '1', pois: [{ name: '武汉大学', pname: '湖北省', cityname: '武汉市', adname: '武昌区', address: '八一路 299 号', location: '114.361,30.537' }] }
const photon = { type: 'FeatureCollection', features: [{ properties: { name: '武汉市', state: '湖北省', country: '中国', extent: [113.696, 31.362, 115.076, 29.972] }, geometry: { coordinates: [114.292, 30.578] } }] }

const URLS = {
  wikidata: 'https://www.wikidata.org/w/api.php',
  ion: 'https://api.cesium.com/',
  tianditu: 'https://api.tianditu.gov.cn/v2/search',
  amap: 'https://restapi.amap.com/v3/place/text',
  photon: 'https://photon.komoot.io/api/',
  nominatim: 'https://nominatim.openstreetmap.org/search',
  wikidata: 'https://www.wikidata.org/w/api.php',
}
const TYPES = ['tianditu', 'amap', 'photon', 'nominatim', 'ion', 'wikidata']

/** The shipped list, optionally patched per provider, as the settings tab would send it. */
const providers = (patch = {}) => TYPES.map(type => ({
  id: type, name: '', type, url: URLS[type], enabled: DEFAULT_ENABLED[type], ...(patch[type] ?? {}),
}))
const custom = (patch = {}) => ({ id: 'photon-lan', name: '内网 Photon', type: 'photon', url: 'https://geo.lan/photon/', enabled: true, ...patch })

async function call(handler, method, data, panel = true) {
  const req = Readable.from(data === undefined ? [] : [JSON.stringify(data)])
  Object.assign(req, { method, headers: panel ? { 'x-dsh-panel': '1' } : {} })
  const res = { writeHead(status) { this.status = status }, end(raw) { this.body = JSON.parse(raw) } }
  await handler(req, res)
  return res
}

test('public geocoding endpoints are available interactively; agent aliases use private services', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-public-place-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const seen = []
  const service = createPlaceService({ env:{}, keyFile:join(dir,'providers.json'), fetchImpl:async url => {
    seen.push(url.hostname)
    return Response.json(photon)
  } })
  const alias = custom({id:'other-name', url:URLS.photon})
  await call(service.handle, 'PUT', {providers:[...providers({photon:{enabled:true}}), alias, custom()]})
  assert.ok(!(await service.listProviders()).some(row => row.source === 'place:other-name'))
  await assert.rejects(service.search({provider:'other-name', query:'Park'}), {code:'interactive_only'})
  assert.deepEqual(seen,[])
  await service.search({provider:'photon-lan', query:'Park'})
  await call(service.handle, 'POST', {provider:'photon-lan', query:'Other park', enhanced:true})
  await call(service.handle, 'POST', {provider:'photon',query:'Park'})
  assert.deepEqual(seen,['geo.lan','geo.lan','photon.komoot.io'])
})

test('place search fits every provider extent and skips invalid POIs', () => {
  const [a] = tiandituResults({ ...ok, area, pois: [{ name: 'bad', lonlat: ',30' }] })
  const [b] = osmResults([osm])
  const [c] = photonResults(photon)
  const [d] = amapResults(amap)
  assert.deepEqual(placeBounds(a), { west: 113.7, south: 29.9, east: 115.1, north: 31.4 })
  assert.deepEqual(placeBounds(a), placeBounds(b))
  // Photon `extent` is [west, north, east, south] and must be reordered, not trusted.
  assert.deepEqual(c.bbox, { west: 113.696, south: 29.972, east: 115.076, north: 31.362 })
  assert.equal(d.name, '武汉大学')
  assert.equal(d.detail, '湖北省 · 武汉市 · 武昌区 · 八一路 299 号')
  assert.ok(Math.abs(d.lon - 114.355483) < 1e-6 && Math.abs(d.lat - 30.539337) < 1e-6)
  const dBox = placeBounds(d)
  assert.equal(dBox.west, d.lon - 0.005)
  assert.equal(dBox.south, d.lat - 0.005)
  assert.equal(dBox.east, d.lon + 0.005)
  assert.equal(dBox.north, d.lat + 0.005)
  assert.deepEqual(osmResults([{ ...osm, lon: '181' }, { ...osm, lat: null }]), [])
  assert.deepEqual(photonResults({ features: [null, { properties: {}, geometry: { coordinates: [1, 2] } }] }), [])
  assert.deepEqual(tiandituResults({ status: { infocode: 3001 } }), [])
  assert.throws(() => tiandituResults({ code: 308010 }))
  assert.throws(() => photonResults({}), /provider/)
  assert.throws(() => amapResults({ status: '0', info: 'INVALID_USER_KEY' }), /denied/)
  assert.throws(() => amapResults({ status: '0', info: 'DAILY_QUERY_OVER_LIMIT' }), /rate/)
  assert.ok(placeBounds({ lon: 0, lat: 0 }).west < 0)
})

test('city statistics refine the original term without pretending to be POIs', () => {
  const city = { name: '武汉市', adminCode: '156420100', count: 2 }
  assert.deepEqual(tiandituResults({ ...ok, resultType: 2, statistics: { priorityCitys: [city], allAdmins: [city] } }), [{ name: '武汉市', region: '156420100' }])
})

test('stored config normalizes providers and migrates every older file shape', () => {
  const fresh = normalizePlaceConfig(null)
  assert.equal(fresh.version, 4)
  assert.deepEqual(fresh.providers.map(p => [p.id, p.type, p.enabled]), [
    ['tianditu', 'tianditu', true], ['amap', 'amap', true], ['photon', 'photon', false], ['nominatim', 'nominatim', false], ['ion', 'ion', false], ['wikidata', 'wikidata', false],
  ])
  // A provider carries its own service URL, so a custom instance is just data.
  assert.deepEqual(fresh.providers.map(p => p.url), TYPES.map(type => URLS[type]))
  assert.equal(fresh.selected, '')

  // v1 `{token}` and v2 `{provider, keys}` fold into the Tianditu/Amap entries.
  assert.equal(normalizePlaceConfig({ token: 'legacy' }).providers[0].key, 'legacy')
  assert.equal(normalizePlaceConfig({ keys: { amap: 'abc_DEF-1', tianditu: 'bad key' } }).providers[1].key, 'abc_DEF-1')
  assert.equal(normalizePlaceConfig({ keys: { tianditu: 'bad key' } }).providers[0].key, undefined)
  assert.equal(normalizePlaceConfig({ provider: 'osm' }).selected, '')
  assert.equal(normalizePlaceConfig({ provider: 'photon' }).selected, 'photon')

  // v3 `{enabled}` map keeps its non-default flags.
  assert.deepEqual(normalizePlaceConfig({ enabled: { photon: true, nominatim: 'yes', tianditu: false } }).providers.map(p => p.enabled), [false, true, true, false, false, false])

  // v4 keeps custom instances, drops junk, and env only seeds the legacy URLs.
  const saved = normalizePlaceConfig({
    selected: 'photon-lan',
    providers: [{ id: 'photon', name: '', type: 'photon', url: 'https://x.example/api', enabled: true }, custom(), { id: 'nope', type: 'osm', url: 'https://y.example' }, { id: 'amap' }],
  })
  assert.deepEqual(saved.providers.map(p => p.id), [...TYPES, 'photon-lan'])
  assert.equal(saved.providers[2].url, 'https://x.example/api')
  assert.equal(saved.selected, 'photon-lan')
  const seeded = normalizePlaceConfig({ provider: 'photon' }, { DSH_PHOTON_SEARCH_URL: 'https://photon.example/api' })
  assert.equal(seeded.providers[2].url, 'https://photon.example/api')
})

test('the settings list is validated before anything is stored', () => {
  assert.equal(validateProviders(providers()).length, TYPES.length)
  assert.deepEqual(validateProviders([...providers(), custom()]).at(-1), { id: 'photon-lan', name: '内网 Photon', type: 'photon', url: 'https://geo.lan/photon/', enabled: true, proxy: 'system' })
  assert.throws(() => validateProviders([]), /input/)
  assert.throws(() => validateProviders(providers().slice(0, 3)), /input/, 'built-in providers may not be removed')
  assert.throws(() => validateProviders([...providers(), custom({ type: 'osm' })]), /input/)
  assert.throws(() => validateProviders([...providers(), custom({ name: '  ' })]), /input/)
  assert.throws(() => validateProviders([...providers(), custom({ url: 'geo.lan/photon' })]), /input/)
  assert.throws(() => validateProviders([...providers(), custom({ id: 'bad id' })]), /input/)
  assert.throws(() => validateProviders([...providers(), custom({ id: 'photon' })]), /input/, 'duplicate ids')
  assert.throws(() => validateProviders([...providers(), ...TYPES.map(() => custom({ id: 'p1' }))].slice(0, 9)), /input/, 'at most 12 providers')
  // A built-in entry may not be renamed to another adapter type.
  assert.throws(() => validateProviders([...providers().slice(1), { ...providers()[0], type: 'photon' }]), /input/)
})

test('host config round trip: default provider, key write, restart and region codes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'place-search.json')
  const calls = []
  const fetchImpl = async url => { calls.push(url); return Response.json({ ...ok, area, pois: [area] }) }
  const handler = createPlaceHandler({ env: {}, keyFile, fetchImpl })
  assert.equal((await call(handler, 'POST', { provider: 'tianditu', query: '武汉' }, false)).status, 403)
  const initial = (await call(handler, 'GET')).body
  // Photon and Nominatim ship disabled, so a keyless install falls back to the
  // first enabled provider (Tianditu) and asks for its key instead of guessing.
  assert.equal(initial.provider, 'tianditu')
  assert.equal(initial.selected, '')
  assert.deepEqual(initial.providers.map(p => [p.id, p.enabled, p.builtin, p.configured]), [
    ['tianditu', true, true, false], ['amap', true, true, false], ['photon', false, true, false], ['nominatim', false, true, false], ['ion', false, true, false], ['wikidata', false, true, false],
  ])
  assert.deepEqual(initial.providers.map(p => p.needsKey), [true, true, false, false, true, false])
  assert.equal((await call(handler, 'POST', { provider: 'tianditu', query: '武汉' })).body.error, 'key')
  assert.equal(calls.length, 0)

  assert.equal((await call(handler, 'PUT', { selected: 'tianditu' })).body.selected, 'tianditu')
  const saved = (await call(handler, 'PUT', { keys: { tianditu: 'example-token' } })).body
  assert.equal(saved.providers[0].configured, true)
  assert.equal((await call(handler, 'PUT', { keys: { tianditu: 'bad key' } })).status, 400)
  const restarted = createPlaceHandler({ env: {}, keyFile, fetchImpl })
  assert.equal((await call(restarted, 'GET')).body.provider, 'tianditu')
  assert.equal((await call(restarted, 'POST', { provider: 'tianditu', query: '武汉', region: 156420100 })).body.results[0].name, '武汉市')
  assert.equal(calls[0].hostname, 'api.tianditu.gov.cn')
  assert.equal(calls[0].searchParams.get('tk'), 'example-token')
  assert.equal(JSON.parse(calls[0].searchParams.get('postStr')).specify, '156420100')
  assert.equal((await call(restarted, 'POST', { provider: 'tianditu', query: '' })).status, 400)
  assert.equal((await call(restarted, 'POST', { provider: 'tianditu', query: '武汉', region: 420100 })).status, 400, 'Tianditu wants a 9-digit adcode')
  assert.equal((await call(restarted, 'POST', { provider: 'photon', query: '武汉' })).body.error, 'disabled')
  // The file keeps the key inside the provider entry (0600), not in a side map.
  const stored = JSON.parse(await readFile(keyFile, 'utf8'))
  assert.equal(stored.version, 1)
  assert.equal(stored.secrets.tianditu, 'example-token')
})

test('a host-managed Tianditu token cannot be overwritten from the panel', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const handler = createPlaceHandler({ env: { TIANDITU_TOKEN: 'private' }, keyFile: join(dir, 'p.json'), fetchImpl: async () => Response.json({ ...ok, area }) })
  const body = (await call(handler, 'GET')).body
  assert.equal(body.providers[0].managed, true)
  assert.equal(body.providers[0].configured, true)
  assert.equal(body.provider, 'tianditu')
  assert.equal((await call(handler, 'PUT', { keys: { tianditu: 'mine' } })).status, 400)
  assert.equal((await call(handler, 'PUT', { providers: providers({ tianditu: { key: 'mine', enabled: true } }) })).status, 400)
  // Other fields of the managed entry stay editable.
  assert.equal((await call(handler, 'PUT', { providers: providers({ tianditu: { enabled: false } }) })).status, 200)
})

test('Amap searches with its own key and reports quota separately from a bad key', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const urls = []
  let reply = () => Response.json(amap)
  const handler = createPlaceHandler({ env: {}, keyFile: join(dir, 'p.json'), fetchImpl: async url => { urls.push(url); return reply() } })
  await call(handler, 'PUT', { providers: providers({ amap: { key: 'amap-key' } }), selected: 'amap' })
  const hit = await call(handler, 'POST', { provider: 'amap', query: '武汉大学', region: 420100 })
  assert.equal(hit.body.results[0].name, '武汉大学')
  assert.equal(urls[0].hostname, 'restapi.amap.com')
  assert.equal(urls[0].searchParams.get('key'), 'amap-key')
  assert.equal(urls[0].searchParams.get('city'), '420100')
  // Amap results are only retained for the current request.
  assert.equal((await call(handler, 'POST', { provider: 'amap', query: '武汉大学', region: 420100 })).status, 200)
  assert.equal(urls.length, 2)
  reply = () => Response.json({ status: '0', info: 'INVALID_USER_KEY' })
  const denied = await call(handler, 'POST', { provider: 'amap', query: '武汉', region: 420100 })
  assert.equal(denied.status, 403)
  assert.equal(denied.body.error, 'denied')
})

test('Photon answers without a service key once the user enables it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const urls = []
  const handler = createPlaceHandler({ env: {}, keyFile: join(dir, 'p.json'), fetchImpl: async url => { urls.push(url); return Response.json(photon) } })
  assert.equal((await call(handler, 'POST', { query: '武汉', language: 'zh' })).body.error, 'key')
  await call(handler, 'PUT', { providers: providers({ tianditu: { enabled: false }, amap: { enabled: false }, photon: { enabled: true } }), selected: 'photon' })
  const hit = await call(handler, 'POST', { query: '武汉', language: 'zh' })
  assert.equal(hit.body.results[0].name, '武汉市')
  assert.equal(urls[0].hostname, 'photon.komoot.io')
  assert.equal(urls[0].searchParams.has('key'), false)
  assert.equal(urls[0].searchParams.get('limit'), '8')
  await call(handler, 'POST', { provider: 'photon', query: '武汉', language: 'en' })
  assert.equal(urls.length, 2)
  assert.equal(urls[1].searchParams.get('lang'), 'en')
})

test('Nominatim caches by query and language, rate limits across clients and follows a custom instance', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let clock = 5000
  const requests = []
  const handler = createPlaceHandler({ env: {}, keyFile: join(dir, 'p.json'), now: () => clock,
    fetchImpl: async (url, init) => {
      assert.equal(url.origin, 'https://search.example.org')
      assert.equal(url.searchParams.has('tk'), false)
      assert.match(init.headers['User-Agent'], /DSH-Digital-Earth/)
      requests.push(url)
      return Response.json([osm])
    } })
  // A user-added Nominatim instance with its own service URL, exactly like a source row.
  await call(handler, 'PUT', { providers: [...providers(), { id: 'osm-mirror', name: 'OSM 镜像', type: 'nominatim', url: 'https://search.example.org/search', enabled: true }], selected: 'osm-mirror' })
  const q = { provider: 'osm-mirror', query: 'Wuhan', language: 'en' }
  assert.equal((await call(handler, 'POST', q)).status, 200)
  assert.equal((await call(handler, 'POST', q)).body.results.length, 1)
  assert.equal((await call(handler, 'POST', { ...q, language: 'zh' })).status, 429)
  clock += 1100
  assert.equal((await call(handler, 'POST', { ...q, language: 'zh' })).status, 200)
  assert.equal(requests.length, 2)
})

test('custom providers are added, renamed, re-pointed and removed without touching keys', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'p.json')
  const urls = []
  const handler = createPlaceHandler({ env: {}, keyFile, fetchImpl: async url => { urls.push(url); return Response.json(photon) } })
  // Key travels once, then the settings tab can rewrite the list without it.
  await call(handler, 'PUT', { keys: { tianditu: 'example-token' } })
  const added = (await call(handler, 'PUT', { providers: [...providers(), custom()] })).body
  assert.deepEqual(added.providers.at(-1), {
    id: 'photon-lan', name: '内网 Photon', type: 'photon', url: 'https://geo.lan/photon/',
    kinds: ['geocode'], proxy: 'system', enabled: true, builtin: false, needsKey: false, configured: false, managed: false,
  })
  assert.equal(added.providers[0].configured, true, 'a list save keeps the stored key')
  const hit = await call(handler, 'POST', { provider: 'photon-lan', query: '武汉' })
  assert.equal(hit.status, 200)
  assert.equal(urls[0].origin, 'https://geo.lan')
  // Re-point it at another mirror.
  const moved = (await call(handler, 'PUT', { providers: [...providers(), custom({ url: 'https://geo2.lan/search' })] })).body
  assert.equal(moved.providers.at(-1).url, 'https://geo2.lan/search')
  await call(handler, 'POST', { provider: 'photon-lan', query: '武汉' })
  assert.equal(urls[1].origin, 'https://geo2.lan')
  // Removing it drops the selection and makes the id unknown to the host.
  const removed = (await call(handler, 'PUT', { providers: providers() })).body
  assert.equal(removed.providers.length, TYPES.length)
  assert.equal(removed.selected, '')
  assert.equal((await call(handler, 'POST', { provider: 'photon-lan', query: '武汉' })).status, 400)
  // Clearing a key needs an explicit empty string; the file is 0600 either way.
  const cleared = (await call(handler, 'PUT', { providers: providers({ tianditu: { key: '' } }) })).body
  assert.equal(cleared.providers[0].configured, false)
})

test('a v1.7.0 token file keeps working after the upgrade', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'place-search.json')
  await writeFile(keyFile, JSON.stringify({ token: 'legacy-token' }))
  const urls = []
  const handler = createPlaceHandler({ env: {}, keyFile, fetchImpl: async url => { urls.push(url); return Response.json({ ...ok, area }) } })
  assert.equal((await call(handler, 'GET')).body.providers[0].configured, true)
  assert.equal((await call(handler, 'POST', { query: '武汉' })).status, 200)
  assert.equal(urls[0].searchParams.get('tk'), 'legacy-token')
})

test('a selection of a disabled provider is reported as empty until it is enabled', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'p.json')
  const handler = createPlaceHandler({ env: {}, keyFile, fetchImpl: async () => Response.json(photon) })
  await call(handler, 'PUT', { selected: 'nominatim' })
  const saved = (await call(handler, 'GET')).body
  assert.equal(saved.selected, '', 'disabled provider is not the selection any more')
  assert.equal(saved.providers[3].enabled, false)
  await call(handler, 'PUT', { providers: providers({ nominatim: { enabled: true } }) })
  const back = (await call(handler, 'GET')).body
  assert.equal(back.selected, 'nominatim', 'enabling restores the stored choice')
  assert.equal(back.provider, 'nominatim')
})

test('only enabled providers answer, and turning them all off leaves none', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const urls = []
  const keyFile = join(dir, 'p.json')
  const handler = createPlaceHandler({ env: {}, keyFile, fetchImpl: async url => { urls.push(url); return Response.json(photon) } })
  // Disabled provider: rejected before any network call, with its own code.
  const off = await call(handler, 'PUT', { providers: providers({ photon: { enabled: false }, nominatim: { enabled: false } }) })
  assert.equal(off.status, 200)
  assert.equal((await call(handler, 'POST', { provider: 'photon', query: '武汉' })).status, 400)
  assert.equal((await call(handler, 'POST', { provider: 'photon', query: '武汉' })).body.error, 'disabled')
  assert.equal(urls.length, 0)
  // Enabling it is enough: no key needed, and the flag survives a restart.
  await call(handler, 'PUT', { providers: providers({ tianditu: { enabled: false }, amap: { enabled: false }, photon: { enabled: true } }), selected: 'photon' })
  assert.equal((await call(handler, 'POST', { query: '武汉' })).status, 200)
  assert.equal(urls[0].hostname, 'photon.komoot.io')
  const restarted = createPlaceHandler({ env: {}, keyFile, fetchImpl: async url => { urls.push(url); return Response.json(photon) } })
  const body = (await call(restarted, 'GET')).body
  assert.equal(body.providers[2].enabled, true)
  assert.equal(body.provider, 'photon')
  // Turning everything off leaves no provider; the panel must explain that, not guess.
  await call(restarted, 'PUT', {
    providers: providers({ tianditu: { enabled: false }, amap: { enabled: false }, wikidata: { enabled: false } }),
    selected: 'photon',
  })
  const none = (await call(restarted, 'GET')).body
  assert.equal(none.provider, '')
  assert.equal(none.selected, '')
  assert.equal((await call(restarted, 'POST', { query: '武汉' })).body.error, 'disabled')
})

test('unified connections migrate both catalogs once, retaining role bindings and write-only keys', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-connections-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  const legacyFile = join(dir, 'place-search.json')
  const sourceFile = join(dir, 'sources.json')
  const legacy = JSON.stringify({ selected: 'amap', keys: { amap: 'legacy-key' } })
  await writeFile(legacyFile, legacy)
  await writeFile(sourceFile, JSON.stringify({
    imagery: [{ id: 'city', name: 'City', type: 'xyz', url: 'https://tiles.example/{z}/{x}/{y}?tk=tile-token' }],
    settings: { imagery: 'city' },
  }))
  const handler = createPlaceHandler({ keyFile, legacyFile, sourceFile, env: {} })
  const desc = (await call(handler, 'GET')).body
  assert.equal(desc.provider, 'amap')
  assert.doesNotMatch(JSON.stringify(desc), /legacy-key|tile-token/)
  assert.deepEqual(desc.providers.find(item => item.id === 'ion').kinds, ['imagery', 'terrain', 'tiles3d'])
  const map = desc.providers.find(item => item.type === 'map')
  assert.equal(map.configured, true)
  assert.equal(map.url, 'https://tiles.example/')
  assert.equal(map.proxy, 'system')
  assert.equal((await resolveConnection(map.id, keyFile)).key, 'tile-token')
  assert.doesNotMatch(JSON.stringify(await listMapConnections(keyFile)), /tile-token/)
  const token = 'abc.' + 'X'.repeat(620) + '.def'
  assert.equal((await call(handler, 'PUT', { providers: desc.providers.map(entry => entry.type === 'ion' ? { ...entry, enabled: true } : entry), keys: { ion: token } })).status, 200)
  assert.equal((await resolveConnection('ion', keyFile)).key, token)
  const data = JSON.parse(await readFile(keyFile, 'utf8'))
  assert.deepEqual(data.bindings, { imagery: map.id, geocode: 'amap' })
  assert.equal(data.secrets[map.id], 'tile-token')
  assert.match((await getMapCatalog(keyFile)).imagery[0].url, /tk=\{key\}/)
  const catalog = { imagery: [{ id: 'asset', type: 'ion', connectionId: 'ion', assetId: 3 }], terrain: [], settings: { imagery: 'asset' } }
  await Promise.all([saveMapCatalog(catalog, keyFile), call(handler, 'PUT', { selected: 'photon' })])
  assert.deepEqual(await getMapCatalog(keyFile), catalog)
  assert.deepEqual(JSON.parse(await readFile(keyFile)).bindings, { imagery: 'ion', geocode: 'photon' })
  assert.equal(await readFile(legacyFile, 'utf8'), legacy)
  if (process.platform !== 'win32') assert.equal((await stat(keyFile)).mode & 0o777, 0o600)
  assert.equal((await call(handler, 'POST', { provider: 'ion', query: 'Paris' })).body.error, 'disabled')
})

test('custom HTTP geocoder maps nested data and uses its own proxy and write-only credential', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-http-geocoder-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const seen = []
  const handler = createPlaceHandler({ env: {}, keyFile: join(dir, 'providers.json'), fetchImpl: async (url, init) => {
    seen.push({ url, init })
    return Response.json({ response: [{ title: '武汉', xy: [114.3, 30.6] }, { title: 'Invalid', xy: [999, 12] }] })
  } })
  const catalog = (await call(handler, 'GET')).body.providers
  const entry = { id: 'custom-http', name: 'Local index', type: 'http', enabled: true, url: 'https://index.example/geocode',
    proxy: 'https://proxy.example:8443', key: 'my-secret',
    template: { params: { term: '{query}', key: '{key}', lang: '{language}' }, results: 'response', name: 'title', longitude: 'xy.0', latitude: 'xy.1' } }
  const saved = await call(handler, 'PUT', { providers: [...catalog, entry] })
  assert.equal(saved.status, 200)
  assert.doesNotMatch(JSON.stringify(saved.body), /my-secret/)
  const hit = await call(handler, 'POST', { provider: entry.id, query: '武汉 & A', language: 'zh' })
  assert.deepEqual(hit.body.results, [{ name: '武汉', lon: 114.3, lat: 30.6, detail: '' }])
  assert.equal(seen[0].url.searchParams.get('term'), '武汉 & A')
  assert.equal(seen[0].url.searchParams.get('key'), entry.key)
  assert.equal(seen[0].init.dispatcher.constructor.name, 'ProxyAgent')
  const moved = { ...saved.body.providers.at(-1), url: 'https://new.example/geocode' }
  assert.equal((await call(handler, 'PUT', { providers: [...catalog, moved] })).body.providers.at(-1).configured, false)
  assert.equal((await call(handler, 'POST', { provider: entry.id, query: '武汉' })).body.error, 'key')
  assert.equal((await call(handler, 'PUT', { providers: [...catalog, { ...entry, proxy: 'file:///local' }] })).status, 400)
  assert.equal((await call(handler, 'PUT', { providers: [...catalog, { ...entry, template: { ...entry.template, params: { term: '{unknown}' } } }] })).status, 400)
})

test('per-connection transport can tunnel a request through an HTTP proxy or contact its origin directly', async t => {
  const upstream = createServer((_req, res) => res.end('online'))
  const proxy = createServer()
  const sockets = new Set()
  let tunnels = 0
  for (const server of [upstream, proxy]) {
    server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    upstream.close()
    proxy.close()
  })
  proxy.on('connect', (_req, client, head) => {
    tunnels++
    const server = connect(upstream.address().port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) server.write(head)
      client.pipe(server).pipe(client)
    })
    client.on('close', () => server.destroy())
  })
  const url = `http://127.0.0.1:${upstream.address().port}/search`
  const init = { signal: AbortSignal.timeout(4000) }
  assert.equal(await (await fetchConnection({ proxy: `http://127.0.0.1:${proxy.address().port}` }, url, init)).text(), 'online')
  assert.equal(tunnels, 1)
  assert.equal(await (await fetchConnection({ proxy: 'direct' }, url, init)).text(), 'online')
  assert.equal(tunnels, 1)
})

test('migration keeps frame-specific origins and keys separate and scrubs the stored map catalog', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-frame-connections-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  const sourceFile = join(dir, 'sources.json')
  const imagery = [{ id: 'frames', name: 'Frames', type: 'xyz', frames: [
    { url: 'https://a.example/{z}/{x}/{y}?api_key=first-secret', label: 'first' },
    { url: 'https://b.example/{z}/{x}/{y}?key=other-secret', label: 'other' },
  ] }]
  await writeFile(sourceFile, JSON.stringify({ imagery, settings: { imagery: 'frames' } }))
  const handler = createPlaceHandler({ keyFile, sourceFile, env: {} })
  assert.equal((await call(handler, 'GET')).status, 200)
  const { mapCatalog, bindings } = JSON.parse(await readFile(keyFile, 'utf8'))
  assert.doesNotMatch(JSON.stringify(mapCatalog), /first-secret|other-secret/)
  const source = mapCatalog.imagery[0]
  assert.equal(source.connectionId, bindings.imagery)
  assert.equal(source.connectionId, source.frames[0].connectionId)
  assert.notEqual(source.connectionId, source.frames[1].connectionId)
  assert.equal((await resolveConnection(source.connectionId, keyFile)).key, 'first-secret')
  assert.equal((await resolveConnection(source.frames[1].connectionId, keyFile)).key, 'other-secret')
})

test('custom POST geocoders encode JSON or form requests and convert points and bounds to WGS84', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-post-geocoder-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const calls = []
  const data = [{ name: 'Wuhan', lon: 114.361, lat: 30.537, extent: [30.50, 30.55, 114.30, 114.40] }]
  const handler = createPlaceHandler({ keyFile: join(dir, 'providers.json'), fetchImpl: async (url, init) => {
    calls.push({ url, init })
    return Response.json(data)
  } })
  const catalog = (await call(handler, 'GET')).body.providers
  for (const encoding of ['json', 'form']) {
    const entry = { id: 'post-geocode', name: 'Test', type: 'http', url: 'https://geocode.example/index',
      template: { method: 'POST', encoding, crs: 'GCJ02', params: { text: '{query}' }, results: '', name: 'name',
        longitude: 'lon', latitude: 'lat', bbox: 'extent', bboxOrder: 'snwe' } }
    assert.equal((await call(handler, 'PUT', { providers: [...catalog, entry] })).status, 200)
    const [row] = (await call(handler, 'POST', { provider: entry.id, query: 'A & B' })).body.results
    const { url, init } = calls.at(-1)
    assert.equal(url.search, '')
    assert.equal(init.method, 'POST')
    assert.equal(encoding === 'json' ? JSON.parse(init.body).text : init.body.get('text'), 'A & B')
    assert.ok(Math.abs(row.lon - 114.355483) < 1e-6 && Math.abs(row.lat - 30.539337) < 1e-6)
    assert.ok(row.bbox.west < row.lon && row.lon < row.bbox.east && row.bbox.south < row.lat && row.lat < row.bbox.north)
    assert.ok(row.bbox.west < 114.297 && row.bbox.south > 30.501)
  }
})

test('Nominatim public endpoint shares an application limit across handlers, protocols and connection IDs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-nominatim-limit-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let time = Date.now() + 2000
  let requests = 0
  const options = { keyFile: join(dir, 'providers.json'), now: () => time, fetchImpl: async () => { requests++; return Response.json([osm]) } }
  const first = createPlaceHandler(options)
  const second = createPlaceHandler(options)
  const rows = (await call(first, 'GET')).body.providers.map(row => row.id === 'nominatim' ? { ...row, enabled: true } : row)
  rows.push({ id: 'alias', name: 'Alias', type: 'http', url: 'https://nominatim.openstreetmap.org/search',
    template: { params: { q: '{query}' }, results: '', name: 'name', longitude: 'lon', latitude: 'lat' } })
  assert.equal((await call(first, 'PUT', { providers: rows })).status, 200)
  assert.equal((await call(first, 'POST', { provider: 'nominatim', query: 'First' })).status, 200)
  assert.equal((await call(second, 'POST', { provider: 'alias', query: 'Second' })).status, 429)
  assert.equal(requests, 1)
  time += 1100
  assert.equal((await call(second, 'POST', { provider: 'alias', query: 'Second' })).status, 200)
  assert.equal(requests, 2)
})

test('connection tests probe bound Esri tiles and separate ion listing from asset authorization', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-provider-probe-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sourceFile = join(dir, 'sources.json')
  await writeFile(sourceFile, JSON.stringify({ imagery: [{ id: 'esri', type: 'xyz', url: 'https://maps.example/tile/{z}/{y}/{x}' }] }))
  const requests = []
  let status = 404
  const handler = createPlaceHandler({ sourceFile, keyFile: join(dir, 'providers.json'), env: {},
    fetchImpl: async (url, init) => {
      requests.push([url.href, init.method])
      return new Response('', { status: url.hostname === 'maps.example' ? 200 : status })
    } })
  const map = (await call(handler, 'GET')).body.providers.find(row => row.type === 'map')
  const probe = provider => call(handler, 'POST', { provider, probe: true })
  assert.equal((await probe(map.id)).body.connected, true)
  assert.deepEqual(requests[0], ['https://maps.example/tile/0/0/0', 'GET'])
  await call(handler, 'PUT', { providers: [...providers({ ion: { enabled: true } }), map], keys: { ion: 'test-token' } })
  assert.deepEqual((await probe('ion')).body, { catalogUnavailable: true })
  status = 401
  assert.equal((await probe('ion')).status, 403)
})

test('Tianditu preserves query/region across real pages and keys the cache by offset and page size', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-place-pages-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const starts = []
  const handler = createPlaceHandler({
    keyFile: join(dir, 'keys.json'), env: { TIANDITU_TOKEN: 'test-only' },
    fetchImpl: async url => {
      const request = JSON.parse(url.searchParams.get('postStr'))
      assert.equal(request.specify, '156420100')
      assert.equal(request.count, 2)
      starts.push(request.start)
      const pois = ['南门', '东门', '西门'].slice(request.start, request.start + request.count)
      return Response.json({ ...ok, count: '3', pois: pois.map(name => ({ name, lonlat: '114.3,30.6' })) })
    },
  })
  const base = { provider: 'tianditu', query: '大学', region: '156420100', pageSize: 2 }
  const first = (await call(handler, 'POST', base)).body
  assert.deepEqual([first.page, first.total, first.nextPage, first.hasMore], [1, 3, 2, true])
  const second = (await call(handler, 'POST', { ...base, page: 2 })).body
  assert.deepEqual([second.results[0].name, second.nextPage, second.hasMore], ['西门', null, false])
  assert.deepEqual((await call(handler, 'POST', base)).body, first)
  assert.deepEqual(starts, [0, 2])
})

test('Amap suggestion identity survives homonyms, absent coordinates, detail lookup and address geocoding', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-place-identity-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const calls = []
  const row = { id: 'B001', name: '青山公园', location: '114.37,30.62', district: '武汉市青山区', adcode: '420107', address: '和平大道' }
  const handler = createPlaceHandler({
    keyFile: join(dir, 'keys.json'), env: {},
    fetchImpl: async url => {
      calls.push(url.pathname)
      switch (url.pathname) {
        case '/v3/assistant/inputtips':
          assert.equal(url.searchParams.get('citylimit'), 'true')
          return Response.json({ status: 1, tips: [row, { ...row, id: 'B002', location: [] }] })
        case '/v5/place/detail':
          assert.equal(url.searchParams.has('keywords'), false)
          assert.equal(url.searchParams.get('id'), 'B002')
          return Response.json({ status: 1, pois: [row, { ...row, id: 'B002' }] })
        case '/v3/geocode/geo':
          assert.equal(url.searchParams.get('address'), '武汉市青山区和平大道1号')
          return Response.json({ status: 1, geocodes: [
            { formatted_address: '同名外地道路', adcode: '320100', level: '道路', location: '118,32' },
            { formatted_address: '武汉市青山区和平大道1号', adcode: '420107', level: '门牌号', location: row.location },
          ] })
        default: assert.fail('Unexpected endpoint: ' + url.pathname)
      }
    },
  })
  const missing = await call(handler, 'POST', { provider: 'amap', query: '公园' })
  assert.deepEqual(missing.body, { error: 'key', provider: 'amap', need: 'web_service_key' })
  assert.deepEqual(calls, [])
  await call(handler, 'PUT', { keys: { amap: 'fixture' } })
  const rows = (await call(handler, 'POST', { provider: 'amap', query: '青山', region: '420107', scope: { mode: 'tips' } })).body.results
  assert.deepEqual(rows.map(item => item.poiId), ['B001', 'B002'])
  assert.equal(rows[0].address, '和平大道')
  assert.equal(rows[1].lon, undefined)
  const exact = (await call(handler, 'POST', { provider: 'amap', poiId: rows[1].poiId })).body
  assert.deepEqual(exact.results.map(item => item.poiId), ['B002'])
  assert.equal(exact.results[0].lon, rows[0].lon)
  const address = (await call(handler, 'POST', { provider: 'amap', query: '武汉市青山区和平大道1号', region: '420107', scope: { mode: 'address' } })).body
  assert.deepEqual(address.results.map(item => [item.adcode, item.level]), [['420107', '门牌号']])
  assert.deepEqual(calls, ['/v3/assistant/inputtips', '/v5/place/detail', '/v3/geocode/geo'])
})

test('v5 full pages do not invent a total, capped pages finish, and unpaged sources reject page 2 before a request', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-place-more-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const queries = []
  const handler = createPlaceHandler({ env: {}, keyFile: join(dir, 'keys.json'), fetchImpl: async url => {
    queries.push(url)
    const count = url.searchParams.get('page_num') === '2' ? 0 : Number(url.searchParams.get('page_size'))
    return Response.json({ status: 1, count: String(count), pois: Array.from({ length: count }, (_, i) => ({ name: '站点' + i, location: '114,30' })) })
  } })
  const saved = await call(handler, 'PUT', { providers: [...providers({ photon: { enabled: true } }), { id: 'amap-v5', name: '高德 v5', type: 'amap', url: 'https://example.org/api/v5/place/text', key: 'fixture', enabled: true }] })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  const base = { provider: 'amap-v5', query: '公交站', region: '420100', pageSize: 2 }
  const first = (await call(handler, 'POST', base)).body
  assert.deepEqual([first.total, first.hasMore, first.nextPage], [null, null, 2])
  assert.equal(queries[0].searchParams.get('city_limit'), 'true')
  assert.equal(queries[0].searchParams.get('region'), '420100')
  const last = (await call(handler, 'POST', { ...base, page: 2 })).body
  assert.deepEqual([last.results.length, last.nextPage, last.hasMore], [0, null, false])
  const cap = (await call(handler, 'POST', { ...base, pageSize: 25, page: 8 })).body
  assert.equal(cap.nextPage, null)
  assert.equal(cap.maxResults, 200)
  const blocked = await call(handler, 'POST', { ...base, pageSize: 25, page: 9 })
  assert.equal(blocked.body.error, 'page')
  assert.equal((await call(handler, 'POST', { provider: 'photon', query: '公交站', page: 2 })).body.error, 'page')
  assert.equal(queries.length, 3)
})

test('external supplements require an enabled connection across searches, suggestions and related lookups', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-place-consent-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const hosts = new Set()
  const handler = createPlaceHandler({ keyFile: join(dir, 'providers.json'), aliasFile: join(dir, 'aliases.json'), env: {}, sourceOnly: false,
    fetchImpl: async url => {
      hosts.add(url.hostname)
      if (url.hostname === 'api.tianditu.gov.cn') return new Response(null, { status: 418 })
      if (url.hostname === 'restapi.amap.com') return Response.json({ status: '1', tips: [], pois: [] })
      return Response.json({ search: [], entities: {}, query: {} })
    } })
  const post = body => call(handler, 'POST', body)
  const setWiki = async enabled => {
    const list = (await call(handler, 'GET')).body.providers
    const saved = await call(handler, 'PUT', { providers: list.map(entry => entry.id === 'wikidata' ? { ...entry, enabled } : entry) })
    assert.equal(saved.status, 200)
  }
  assert.equal((await call(handler, 'PUT', { keys: { amap: 'fixture', tianditu: 'fixture' } })).status, 200)
  const related = { mode: 'related', ids: ['Q90'] }
  async function checkDomesticOnly() {
    hosts.clear()
    for (const query of ['台北故宫', '中华民国总统府', '台北101', '钓鱼岛', '阿克赛钦', '巴黎铁塔']) {
      for (const options of [{}, { enhanced: true }, { enhanced: true, suggest: true }]) {
        const result = await post({ provider: 'amap', language: 'zh', query, ...options })
        assert.equal(result.status, 200)
        assert.deepEqual(result.body.results, [])
      }
    }
    const blocked = await post({ provider: 'tianditu', query: '台北故宫', enhanced: true })
    assert.equal(blocked.body.error, 'tiandituBlocked')
    assert.equal((await post(related)).body.error, 'disabled')
    assert.deepEqual([...hosts].sort(), ['api.tianditu.gov.cn', 'restapi.amap.com'])
  }
  await checkDomesticOnly()
  await setWiki(true)
  hosts.clear()
  const result = await post({ provider: 'amap', query: '巴黎铁塔', enhanced: true })
  assert.equal(result.body.results[0].source.id, 'wikidata')
  assert.equal((await post(related)).status, 200)
  assert.deepEqual([...hosts].sort(), ['restapi.amap.com', 'www.wikidata.org', 'zh.wikipedia.org'])
  await setWiki(false)
  await checkDomesticOnly()
})
