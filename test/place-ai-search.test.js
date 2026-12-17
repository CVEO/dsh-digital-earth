import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createPlaceModelSettings } from '../src/host/place-model.js'
import { createExternalPlaceModels } from '../src/host/place-external-models.js'
import { createPlaceRewriter, probeExternalPlaceModel } from '../src/host/place-rewrite.js'
import { createPlaceService } from '../src/host/place-search.js'
import { spatialPlaceChildren } from '../src/host/place-spatial-children.js'
import { enhancedPlaces, placeInfo } from '../src/host/places-enhanced.js'
import { viewportFocus } from '../src/host/place-routing.js'

test('AI search follows the conversation by default and honors an explicit model override', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-ai-places-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [
    { id: 'amap', type: 'amap', key: 'test' }, { id: 'tianditu', type: 'tianditu', key: 'test' },
    { id: 'photon', type: 'photon', enabled: true },
  ] }))
  const calls = [], models = []
  let chatModel = 'default'
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'dsh', model: chatModel }) },
    sessionController: {
      projections: ({ sessionId }) => ({ values: { modelSelection: { next: { provider: 'dsh', model: sessionId === 'session-a' ? chatModel : 'other-chat' } } } }),
      modelCatalog: () => ({ groups: [{ id: 'dsh', name: 'DSH', models: [{ id: 'default', name: 'Default' }] },
        { id: 'another', name: 'Another provider', models: [{ id: 'fast', name: 'Fast' }] }] }),
    },
    llm: { async *stream({ model, messages }) {
      models.push(model)
      const { query } = JSON.parse(messages[0].content[0].text)
      const result = query === '江城音乐厅俗称'
        ? { canonicalQueries: ['琴台音乐厅'], regionHint: { countryCode: 'CN', city: '武汉市' }, subQueries: ['音乐厅正门'] }
        : { canonicalQueries: ['Elizabeth Tower'], regionHint: { countryCode: 'GB', city: 'London' } }
      yield { type: 'text-delta', text: JSON.stringify(result) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } },
  }
  const file = join(dir, 'search-model.json')
  const aiModels = createPlaceModelSettings({}, name => services[name], { file })
  const rewrite = createPlaceRewriter({}, name => services[name], { selectModel: aiModels.current })
  const service = createPlaceService({ keyFile, aliasFile: join(dir, 'aliases.json'), env: {}, aiModels, rewrite, sourceOnly: false, fetchImpl: async url => {
    const source = url.hostname
    const keyword = url.searchParams.get('keywords') ?? url.searchParams.get('q') ?? JSON.parse(url.searchParams.get('postStr') ?? 'null')?.keyWord
    calls.push([source, keyword])
    if (source === 'www.wikidata.org') return Response.json({ search: [] })
    if (source === 'api.tianditu.gov.cn') return Response.json({ status: [{ infocode: '1000' }], pois: [] })
    if (source === 'photon.komoot.io') return Response.json({ features: keyword === 'Elizabeth Tower' ? [{
      properties: { name: keyword, city: 'London', countrycode: 'GB' }, geometry: { coordinates: [-0.1246, 51.5007] },
    }] : [] })
    return Response.json({ status: '1', pois: keyword === '琴台音乐厅' ? [
      { name: keyword, cityname: '武汉市', location: '114.27,30.56', adcode: '420105' },
    ] : [] })
  } })
  const modelEndpoint = async body => {
    const request = Readable.from(body ? [JSON.stringify(body)] : [])
    request.method = body ? 'POST' : 'GET'
    request.url = body ? '/places' : '/places?models=1'
    request.headers = { 'x-dsh-panel': '1' }
    let status, data
    await service.handle(request, { writeHead(code) { status = code }, end(json) { data = JSON.parse(json) } })
    return { status, data }
  }
  const initial = await modelEndpoint()
  assert.deepEqual(initial.data.selected, { provider: 'dsh-default', model: 'auto' })
  assert.deepEqual(initial.data.groups.map(group => group.name), ['DSH', 'Another provider'])
  chatModel = 'chat-switched'
  const query = { query: '江城音乐厅俗称', sessionId: 'session-a', language: 'zh' }
  await service.search({ ...query, enhanced: false }, undefined, true)
  await service.search({ ...query, enhanced: true, suggest: true }, undefined, true)
  await service.search({ ...query, enhanced: true, ai: false }, undefined, true)
  assert.deepEqual(models, [])
  const first = await service.search({ ...query, enhanced: true }, undefined, true)
  assert.equal(first.aiStatus, 'used')
  assert.deepEqual(first.results[0].childQueries, ['音乐厅正门'])
  assert.equal(first.results[0].name, '琴台音乐厅')
  assert.ok(calls.some(([provider, term]) => provider === 'api.tianditu.gov.cn' && term === '琴台音乐厅'))
  assert.equal((await service.search({ ...query, enhanced: true }, undefined, true)).aiStatus, 'cached')
  const picked = { provider: 'another', model: 'fast' }
  assert.deepEqual((await modelEndpoint({ mode: 'setAiModel', selection: picked })).data.selected, picked)
  assert.equal((await modelEndpoint({ mode: 'setAiModel', selection: { provider: 'other', model: 'unknown' } })).status, 400)
  assert.equal((await service.search({ ...query, enhanced: true }, undefined, true)).aiStatus, 'used')
  const abroad = await service.search({ query: '海外钟楼', language: 'zh', enhanced: true }, undefined, true)
  assert.equal(abroad.results[0].source.type, 'photon')
  assert.deepEqual(models, ['chat-switched', 'fast', 'fast'])
  assert.deepEqual(await createPlaceModelSettings({}, name => services[name], { file }).current(), picked)
  await aiModels.choose({ provider: 'dsh-default', model: 'auto' })
  assert.equal((await aiModels.current({ sessionId: 'session-b' })).model, 'other-chat')
})

test('model deadline releases search and spatial expansion filters off-site matches', async () => {
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'dsh', model: 'slow' }) },
    llm: { async *stream() { await new Promise(resolve => setTimeout(resolve, 40)) } },
  }
  const rewrite = createPlaceRewriter({}, name => services[name], { timeout: 5 })
  const fallback = await rewrite({ query: '东湖' })
  assert.equal(fallback.status, 'fallback')
  assert.equal(fallback.reason, 'timeout')
  const bounds = [114.35, 30.54, 114.46, 30.61]
  const rows = await spatialPlaceChildren({ name: '东湖', lon: 114.40, lat: 30.58, bounds, queries: ['磨山景区'] }, {
    providers: [{ id: 'photon', type: 'photon' }], lookup: async request => {
      assert.deepEqual(request.within, bounds)
      return { results: [{ name: '磨山景区', lon: 114.41, lat: 30.56 }, { name: '磨山景区', lon: 120, lat: 30 },
        { name: '磨山景区停车场', lon: 114.42, lat: 30.57 }] }
    },
  })
  assert.deepEqual(rows.map(row => row.name), ['磨山景区'])
})

test('AI rewrite caches by local viewport grid and aborts long reasoning', async () => {
  const centers = []
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'dsh', model: 'test' }) },
    llm: { async *stream({ messages, maxTokens, reasoningEffort }) {
      assert.equal(maxTokens, 256)
      assert.equal(reasoningEffort, 'off')
      const { query, mapCenter } = JSON.parse(messages[0].content[0].text)
      centers.push(mapCenter)
      if (query === '慢推理') yield { type: 'reasoning-delta', text: '想'.repeat(161) }
      yield { type: 'text-delta', text: '{"canonicalQueries":["武汉东湖"]}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } },
  }
  const rewrite = createPlaceRewriter({}, name => services[name])
  const search = viewport => rewrite({ query: '东湖', viewport: viewportFocus(viewport) })
  assert.equal((await search([114.1, 30.35, 114.4, 30.65])).status, 'used')
  assert.equal((await search([114.13, 30.37, 114.43, 30.67])).status, 'cached')
  assert.equal((await search([116, 39.8, 116.5, 40.2])).status, 'used')
  assert.equal((await search([-170, -80, 170, 80])).status, 'used')
  assert.deepEqual(centers, [[114.25, 30.5], [116.25, 40], undefined])
  assert.equal((await rewrite({ query: '慢推理' })).reason, 'reasoning')
})

test('exact preview remains stable when AI changes score and supplies additional rows', async () => {
  const asPlace = (name, city, lon) => placeInfo({ name, city, lon, lat: 30 }, { id: 'amap', type: 'amap' })
  const original = [asPlace('青云湖', '甲市', 114), asPlace('青云湖', '乙市', 118)]
  const extra = asPlace('青云公园', '乙市', 118.1)
  const events = []
  const result = await enhancedPlaces({ query: '青云湖', ai: true, candidatePool: true }, {
    primary: 'amap', sourceOnly: true, lookup: async () => ({ results: original, provider: 'amap', type: 'amap' }),
    routeLookup: async () => ({ status: 'used', ai: { status: 'used' },
      rewrite: { canonicalQueries: [extra.name], regionHint: { city: '乙市' } }, aiRows: [extra] }),
    onPreview: (rows, detail) => events.push({ rows: rows.map(row => row.lon), ai: Boolean(detail?.ai) }),
  })
  assert.deepEqual(events.map(event => event.rows), [[114, 118], [114, 118, 118.1]])
  assert.equal(events[1].ai, true)
  assert.deepEqual(result.results.map(row => row.lon), [114, 118, 118.1])
  assert.deepEqual([result.ai.added, result.ai.topChanged], [1, false])
})

test('external search models work independently of DSH and keep their keys out of responses', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-external-model-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const external = createExternalPlaceModels({ file: join(dir, 'external.json') })
  const create = { name: 'Fast', baseUrl: 'https://llm.example/v1', model: 'fast-1', apiKey: 'fixture-secret' }
  const selection = await external.save(create)
  assert.ok(selection)
  const [publicModel] = await external.list()
  assert.equal(publicModel.hasKey, true)
  assert.equal(publicModel.apiKey, undefined)
  const aiModels = createPlaceModelSettings({}, () => null, { external, file: join(dir, 'selected.json') })
  const selected = await aiModels.choose(selection)
  let requested
  const rewrite = createPlaceRewriter({}, () => null, { selectModel: aiModels.current, externalModels: external, fetchImpl: async (endpoint, options) => {
    requested = { endpoint, options, body: JSON.parse(options.body) }
    return Response.json({ choices: [{ message: { content: '{"canonicalQueries":["琴台音乐厅"]}' } }] })
  } })
  assert.equal((await rewrite({ query: '江城音乐厅' })).status, 'used')
  assert.equal(requested.endpoint, 'https://llm.example/v1/chat/completions')
  assert.equal(requested.options.headers.authorization, 'Bearer fixture-secret')
  assert.equal(requested.body.model, 'fast-1')
  assert.equal(requested.body.max_tokens, 256)
  await external.save({ ...publicModel, baseUrl: 'https://another.example/v1', apiKey: '' })
  assert.equal((await rewrite({ query: '江城音乐厅' })).status, 'used')
  assert.equal(requested.options.headers.authorization, undefined)
  assert.deepEqual(await aiModels.current(), selected)
})

test('model connection check verifies rewrite output and summarizes provider errors', async () => {
  const model = { baseUrl: 'https://fixture.test/v1', model: 'fixture', apiKey: 'private-key' }
  const valid = await probeExternalPlaceModel(model, undefined,
    async () => Response.json({ choices: [{ message: { content: '{"canonicalQueries":["故宫博物院"]}' } }] }))
  assert.equal(valid.status, 'ok')
  assert.ok(Number.isInteger(valid.elapsedMs))
  const malformed = await probeExternalPlaceModel(model, undefined,
    async () => Response.json({ choices: [{ message: { content: 'Plain prose' } }] }))
  assert.equal(malformed.status, 'format')
  const denied = await probeExternalPlaceModel(model, undefined,
    async () => Response.json({ error: { message: 'private-key' } }, { status: 401 }))
  assert.deepEqual(Object.keys(denied).sort(), ['elapsedMs', 'status'])
  assert.equal(denied.status, 'credentials')
})

test('single-source Amap expands Taipei names and returns East Lake children in the search response', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-one-provider-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [{ id: 'amap', type: 'amap', key: 'fixture' },
    { id: 'photon', type: 'photon', enabled: true }] }))
  const domains = []
  const places = {
    总统府: { name: '总统府', cityname: '南京市', adcode: '320102', location: '118.79,32.04' },
    台北总统府: { name: '总统府', cityname: '南京市', adcode: '320102', location: '118.79,32.04' },
    台湾地区领导人办公场所: { name: '台湾地区领导人办公场所', cityname: '台北市', adcode: '710101', location: '121.51,25.04' },
    东湖: { name: '武汉东湖', cityname: '武汉市', type: '湖泊', location: '114.405,30.57' },
    东湖梨园: { name: '东湖生态旅游风景区梨园', cityname: '武汉市', location: '114.375,30.575' },
    东湖听涛景区: { name: '东湖听涛景区', cityname: '武汉市', location: '114.37,30.56' },
    琴台音乐厅: { name: '琴台音乐厅', cityname: '武汉市', location: '114.27,30.56' },
    武汉大学信息学部1号教学楼: { name: '武汉大学信息学部1号教学楼', cityname: '武汉市', location: '114.361,30.526' },
  }
  const rewrite = async ({ query }) => ({ status: 'used', modelName: 'Fixture', elapsedMs: 7,
    rewrite: { canonicalQueries: query === '武汉音乐地标' ? ['琴台音乐厅', '未收录地标'] : [query] } })
  const service = createPlaceService({ keyFile, env: {}, aliasFile: join(dir, 'aliases.json'), sourceOnly: true, rewrite, fetchImpl: async url => {
    domains.push(url.hostname)
    const keyword = url.searchParams.get('keywords')
    return Response.json({ status: '1', pois: places[keyword] ? [places[keyword]] : [] })
  } })
  const search = (query, ai = false) => service.search({ query, enhanced: true, ai }, undefined, true)
  const taipei = await search('台北总统府')
  assert.deepEqual(taipei.results.map(row => [row.name, row.match_text]), [['台湾地区领导人办公场所', '台北总统府']])
  assert.deepEqual((await search('总统府')).results.map(row => row.city), ['南京市', '台北市'])
  const eastLake = await search('东湖')
  assert.equal(eastLake.results[0].name, '武汉东湖')
  assert.ok(eastLake.relatedPlaces.some(row => row.name === '东湖生态旅游风景区梨园' && row.coordinates.length === 2))
  assert.equal(eastLake.results[1].related_label, '东湖梨园')
  assert.equal((await search('武大信部一叫')).results[0].name, '武汉大学信息学部1号教学楼')
  const original = await search('武汉音乐地标')
  assert.equal(original.results.length, 0)
  assert.equal(original.ai, undefined)
  const augmented = await search('武汉音乐地标', true)
  assert.equal(augmented.results[0].name, '琴台音乐厅')
  assert.deepEqual(augmented.ai.queried, [{ query: '琴台音乐厅', returned: 1 }, { query: '未收录地标', returned: 0 }])
  assert.deepEqual([augmented.ai.modelName, augmented.ai.added, augmented.ai.topChanged], ['Fixture', 1, true])
  const unchanged = await search('总统府', true)
  assert.deepEqual([unchanged.ai.queried, unchanged.ai.added, unchanged.ai.topChanged], [[], 0, false])
  assert.deepEqual([...new Set(domains)], ['restapi.amap.com'])
})

test('single-source recall handles unseen place names, locality, exact numbers and direct children', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-general-place-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [{ id: 'amap', type: 'amap', key: 'fixture' }] }))
  const place = (name, cityname, location, fields = {}) => ({ name, cityname, location, ...fields })
  const calls = []
  const service = createPlaceService({ keyFile, env: {}, aliasFile: join(dir, 'aliases.json'), sourceOnly: true, fetchImpl: async url => {
    assert.equal(url.hostname, 'restapi.amap.com')
    const query = url.searchParams.get('keywords')
    calls.push(query)
    const found = {
      '苏州市 拙政': [place('拙政园', '苏州市', '120.63,31.32'), place('拙政园', '杭州市', '120.16,30.25')],
      '星河大厦2号楼': [place('星河大厦1号楼', '广州市', '113.3,23.14'), place('星河大厦2号楼', '广州市', '113.3,23.15')],
      '星光101': [place('星光101观景台', '广州市', '113.3,23.14'), place('星光101大楼', '广州市', '113.3,23.15')],
      '云河大学': [place('云河大学', '广州市', '113.31,23.14')],
      '星光博物馆': [place('星光博物馆北院区(建设中)', '广州市', '113.32,23.15'), place('星光博物馆', '广州市', '113.31,23.14')],
      '春江市江南省博物馆': [place('春江博物馆', '春江市', '113.32,23.16'), place('江南省博物馆(新馆区)', '春江市', '113.32,23.15')],
      '春江市青山区星光公园': [place('春江市青山区办公中心', '春江市', '113.32,23.16', { adname: '青山区' }),
        place('春江星光公园', '春江市', '113.33,23.15', { adname: '青山区', type: '风景名胜;公园' })],
      '云河大学 教学楼': [place('云河大学勤学楼', '广州市', '113.313,23.142'),
        place('云河大学停车场', '广州市', '113.312,23.142'), place('云河大学东教学楼', '广州市', '114.5,23.142')],
    }[query]
    return Response.json({ status: '1', pois: found ?? [], tips: [] })
  } })
  const search = query => service.search({ query, enhanced: true }, undefined, true)
  const gardens = await search('苏州市拙政圆')
  assert.deepEqual(gardens.results.map(row => [row.name, row.city]), [['拙政园', '苏州市']])
  assert.ok(calls.includes('苏州市 拙政'))
  assert.deepEqual((await search('星河大厦2号楼')).results.map(row => row.name), ['星河大厦2号楼'])
  assert.equal((await search('星光101')).results[0].name, '星光101大楼')
  assert.equal((await search('星光博物馆')).results[0].name, '星光博物馆')
  assert.equal((await search('春江市江南省博物馆')).results[0].name, '江南省博物馆(新馆区)')
  assert.deepEqual((await search('春江市青山区星光公园')).results.map(row => row.name), ['春江星光公园'])
  assert.deepEqual((await search('帮我找一下云河大学在哪')).relatedPlaces.map(row => [row.name, row.related_group]), [['云河大学勤学楼', 'campus']])
})
