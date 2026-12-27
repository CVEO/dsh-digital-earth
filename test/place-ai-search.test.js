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
import { rewrittenTerm, viewportFocus } from '../src/host/place-routing.js'
import { createPlaceSupplementQueue } from '../src/host/place-supplement-queue.js'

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
        ? { intent: 'lookup', canonicalQueries: ['琴台音乐厅'], regionHint: { countryCode: 'CN', city: '武汉市' }, subQueries: ['音乐厅正门'] }
        : { intent: 'lookup', canonicalQueries: ['Elizabeth Tower'], regionHint: { countryCode: 'GB', city: 'London' } }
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

test('AI rewrite caches by local viewport grid and accepts reasoning within its time budget', async () => {
  const centers = []
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'dsh', model: 'test' }) },
    llm: { async *stream({ messages, maxTokens, reasoningEffort }) {
      assert.equal(maxTokens, 640)
      assert.equal(reasoningEffort, 'off')
      const { query, mapCenter } = JSON.parse(messages[0].content[0].text)
      centers.push(mapCenter)
      if (query === '慢推理') yield { type: 'reasoning-delta', text: '想'.repeat(161) }
      yield { type: 'text-delta', text: '{"intent":"lookup","canonicalQueries":["武汉东湖"]}' }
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
  assert.equal((await rewrite({ query: '慢推理' })).status, 'used')
})

test('AI rewrite falls back to first declared reasoning effort when off/low are unsupported', async () => {
  let seenEffort
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'radius', model: 'mistral-large-4' }) },
    llm: {
      resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'medium' }, { id: 'high' }] } }),
      async *stream({ reasoningEffort }) {
        seenEffort = reasoningEffort
        yield { type: 'text-delta', text: '{"intent":"lookup","canonicalQueries":["武汉东湖"]}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }
  const rewrite = createPlaceRewriter({}, name => services[name])
  assert.equal((await rewrite({ query: '东湖' })).status, 'used')
  assert.equal(seenEffort, 'medium')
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
    return Response.json({ choices: [{ message: { content: '{"intent":"lookup","canonicalQueries":["琴台音乐厅"]}' } }] })
  } })
  assert.equal((await rewrite({ query: '江城音乐厅' })).status, 'used')
  assert.equal(requested.endpoint, 'https://llm.example/v1/chat/completions')
  assert.equal(requested.options.headers.authorization, 'Bearer fixture-secret')
  assert.equal(requested.body.model, 'fast-1')
  assert.equal(requested.body.max_tokens, 640)
  await external.save({ ...publicModel, baseUrl: 'https://another.example/v1', apiKey: '' })
  assert.equal((await rewrite({ query: '江城音乐厅' })).status, 'used')
  assert.equal(requested.options.headers.authorization, undefined)
  assert.deepEqual(await aiModels.current(), selected)
})

test('model connection check verifies rewrite output and summarizes provider errors', async () => {
  const model = { baseUrl: 'https://fixture.test/v1', model: 'fixture', apiKey: 'private-key' }
  const valid = await probeExternalPlaceModel(model, undefined,
    async () => Response.json({ choices: [{ message: { content: '{"intent":"lookup","canonicalQueries":["故宫博物院"]}' } }] }))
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
    东湖: [{ name: '武汉东湖', cityname: '武汉市', type: '湖泊', location: '114.405,30.57' },
      { name: '东湖自然保护区', cityname: '武汉市', location: '114.42,30.58' }],
    武汉东湖: [{ name: '东湖生态旅游风景区', cityname: '武汉市', location: '114.41,30.55' },
      { name: '武汉市东湖生态旅游风景区海事处', cityname: '武汉市', location: '114.42,30.58' }],
    丹水河: { name: '丹水河', cityname: '南阳市', adcode: '411325', location: '111.8,33.06' },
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
    return Response.json({ status: '1', pois: places[keyword] ? [].concat(places[keyword]) : [] })
  } })
  const search = (query, ai = false) => service.search({ query, enhanced: true, ai }, undefined, true)
  const taipei = await search('台北总统府')
  assert.deepEqual(taipei.results.map(row => [row.name, row.match_text]), [['台湾地区领导人办公场所', '台北总统府']])
  assert.deepEqual((await search('总统府')).results.map(row => row.city), ['南京市', '台北市'])
  const instant = await service.search({ query: '东湖', enhanced: true, ai: true, deferChildren: true }, undefined, true)
  const visible = instant.results.find(row => row.children?.length)
  assert.ok(visible)
  assert.ok(visible.children.some(child => child.name === '磨山景区'))
  assert.ok(visible.children.some(child => child.name === '郭郑湖'))
  assert.equal(instant.relatedPlaces, undefined)
  const eastLake = await search('东湖')
  assert.equal(eastLake.results[0].name, '武汉东湖')
  assert.ok(eastLake.relatedPlaces.some(row => row.name === '东湖生态旅游风景区梨园' && row.coordinates.length === 2))
  assert.equal(eastLake.results[1].name, '东湖自然保护区')
  assert.equal(eastLake.results[2].related_label, '东湖梨园')
  const scenicArea = await search('武汉东湖')
  assert.equal(scenicArea.relatedParent.name, '东湖生态旅游风景区')
  assert.deepEqual(scenicArea.relatedSuggestions.map(child => child.name), ['东湖梨园', '听涛景区', '磨山景区', '东湖绿道', '落雁景区', '吹笛景区'])
  assert.deepEqual(scenicArea.relatedPlaces.map(child => child.related_label), ['东湖梨园', '听涛景区'])

  const river = await search('丹水河')
  assert.equal(river.results[0].city, '南阳市')
  const crossing = river.results[1]
  assert.equal(crossing.regionLabel, '湖北省 · 荆州市 · 公安县')
  assert.deepEqual(crossing.coordinates, [112.28446, 30.01097])
  assert.equal(crossing.reference_point, 'mapped_crossing')
  assert.match(crossing.geometryUrl, /^https:\/\/www\.openstreetmap\.org\/way\//)
  assert.equal((await search('湖北公安县丹水河')).results[0].name, '丹水河（民生四路河段）')
  assert.ok(!(await search('河南丹水河')).results.some(row => row.reference_point === 'mapped_crossing'))
  assert.equal((await search('武大信部一叫')).results[0].name, '武汉大学信息学部1号教学楼')
  const original = await search('武汉音乐地标')
  assert.equal(original.results.length, 0)
  assert.equal(original.ai, undefined)
  const augmented = await search('武汉音乐地标', true)
  assert.equal(augmented.results[0].name, '琴台音乐厅')
  assert.deepEqual(augmented.ai.queried, [{ query: '琴台音乐厅', returned: 1, verified: 1 }, { query: '未收录地标', returned: 0, verified: 0 }])
  assert.equal(augmented.results[0].matched_rewrite, '琴台音乐厅')
  assert.deepEqual([augmented.ai.modelName, augmented.ai.added, augmented.ai.topChanged], ['Fixture', 1, true])
  const unchanged = await search('总统府', true)
  assert.equal(unchanged.ai, undefined)
  assert.deepEqual([...new Set(domains)], ['restapi.amap.com'])
})

test('rewrite terms accept qualified name variants and keep geographic and building constraints', () => {
  const model = { canonicalQueries: ['北京央视大楼', '中央广播电视总台总部大楼'], regionHint: { city: '北京市', countryCode: 'CN' } }
  const beijing = { city: '北京市', countryCode: 'CN' }
  assert.equal(rewrittenTerm({ ...beijing, name: '新央视大楼' }, model), '北京央视大楼')
  assert.equal(rewrittenTerm({ ...beijing, name: '中央广播电视总台(光华路办公区)' }, model), '中央广播电视总台总部大楼')
  assert.equal(rewrittenTerm({ ...beijing, name: '央视大楼(停车场)' }, model), undefined)
  assert.equal(rewrittenTerm({ name: '新央视大楼', city: '济南市', countryCode: 'CN' }, model), undefined)
  assert.equal(rewrittenTerm({ ...beijing, name: '星河大楼(3号楼)' },
    { ...model, canonicalQueries: ['星河大楼'] }), undefined)
})

test('supplemental requests stop on rate limit and recover without touching the primary lookup', async () => {
  const queue = createPlaceSupplementQueue()
  const signal = AbortSignal.timeout(3000)
  const limited = queue(async () => { throw Object.assign(new Error('rate'), { status: 429 }) }, signal)
  const queued = queue(async () => assert.fail('Cooldown request reached provider'), signal)
  await assert.rejects(limited, { status: 429 })
  await assert.rejects(queued, { code: 'rate' })
})

test('explicit Wikidata search distinguishes network errors, timeouts, and empty results', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-wiki-errors-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'wikidata', providers: [{ id: 'wikidata', type: 'wikidata', enabled: true }] }))
  let next
  const service = createPlaceService({ keyFile, env: {}, aliasFile: join(dir, 'aliases.json'), fetchImpl: async () => {
    if (next) throw next
    return Response.json({ search: [] })
  } })
  const run = query => service.search({ query, provider: 'wikidata', enhanced: true, ai: false }, undefined, true)
  assert.deepEqual((await run('空旷地点')).results, [])
  next = new TypeError('network')
  await assert.rejects(run('网络地点'), { code: 'wikidataNetwork' })
  next = new DOMException('wait', 'TimeoutError')
  await assert.rejects(run('超时地点'), { code: 'wikidataTimeout' })
})

test('AI city searches return verified cities and report model use, cache and fallback', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-ai-city-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [{ id: 'amap', type: 'amap', key: 'fixture' }] }))
  const citySearch = '海南旅游最火的城市'
  const building = { name: '海南旅游大楼', cityname: '海口市', location: '110.35,20.03' }
  const cities = {
    三亚: { name: '三亚市', level: 'city', adcode: '460200', center: '109.51,18.25' },
    海口市: { name: '海口市', level: 'city', adcode: '460100', center: '110.2,20.04' },
    都江堰: { name: '都江堰市', level: 'district', adcode: '510181', center: '103.65,31.0' },
  }
  const responses = {
    [citySearch]: { intent: 'resolve', targetType: 'city', canonicalQueries: ['三亚', '海口市'], regionHint: { countryCode: 'CN', region: '海南省' } },
    四川周末去哪座城: { intent: 'resolve', targetType: 'city', canonicalQueries: ['都江堰'] },
    海南最适合度假的城市: { intent: 'resolve', targetType: 'city', canonicalQueries: [building.name] },
    海南值得去的城市: 'invalid JSON',
  }
  let modelCalls = 0
  const rewrite = createPlaceRewriter({}, name => ({
    agentDefaultModel: { currentSelection: () => ({ provider: 'dsh', model: 'deepseek-flash' }) },
    llm: { async *stream({ system, messages }) {
      modelCalls += 1
      assert.match(system, /targetType/)
      const { query, evidence } = JSON.parse(messages[0].content[0].text)
      const response = evidence ? { selectedIds: evidence.observations.map(row => row.id), nextQueries: [] } : responses[query]
      yield { type: 'text-delta', text: JSON.stringify(response) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } },
  })[name])
  const service = createPlaceService({ keyFile, env: {}, aliasFile: join(dir, 'aliases.json'), rewrite, fetchImpl: async url => {
    assert.equal(url.hostname, 'restapi.amap.com')
    const keyword = url.searchParams.get('keywords')
    if (url.pathname === '/v3/config/district') return Response.json({ status: '1', districts: cities[keyword] ? [cities[keyword]] : [] })
    return Response.json({ status: '1', pois: [building] })
  } })
  const search = (query, ai = true) => service.search({ query, enhanced: true, ai, provider: 'amap' }, undefined, true)
  const result = await search(citySearch)
  assert.equal(result.targetType, 'city')
  assert.deepEqual(result.results.map(row => [row.name, row.placeType]), [['三亚市', 'city'], ['海口市', 'city']])
  assert.deepEqual([result.ai.status, result.ai.modelName, result.ai.added], ['used', 'deepseek-flash', 2])
  assert.deepEqual(result.ai.queried.map(query => query.verified), [1, 1])
  assert.equal((await search(citySearch)).ai.status, 'cached')
  assert.equal(modelCalls, 2)
  assert.equal((await search('四川周末去哪座城')).results[0]?.name, '都江堰市')
  assert.deepEqual((await search('海南最适合度假的城市')).results, [])
  assert.deepEqual((await search(citySearch, false)).results, [])
  const fallback = await search('海南值得去的城市')
  assert.equal(fallback.ai.status, 'fallback')
  assert.deepEqual(fallback.results, [])
  assert.equal((await search(building.name, false)).results[0]?.name, building.name)
})

test('AI reads actual map candidates, corrects a mistaken initial query and accepts only observed places', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-semantic-place-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [{ id: 'amap', type: 'amap', key: 'fixture' }] }))
  const hometown = '周恩来家乡'
  const tunnel = '上海外滩通往浦东的彩色灯光隧道'
  const unknown = '那位作者搬走前住的地方'
  const calls = []
  const reviews = []
  const rewriter = createPlaceRewriter({}, name => ({
    agentDefaultModel: { currentSelection: () => ({ provider: 'dsh', model: 'test-model' }) },
    llm: { async *stream({ messages }) {
      const { query, evidence } = JSON.parse(messages[0].content[0].text)
      let result
      if (!evidence) {
        result = query === hometown ? { intent: 'lookup', canonicalQueries: ['周恩来纪念馆'] }
          : { intent: 'resolve', canonicalQueries: query === tunnel ? ['外白渡桥'] : [] }
      } else {
        reviews.push({ query, ...evidence })
        const { observations, final } = evidence
        const select = names => observations.filter(row => names.includes(row.name)).map(row => row.id)
        if (query === hometown) result = { intent: 'resolve', targetType: 'locality',
          selectedIds: select(['淮安市', '绍兴市']), nextQueries: final ? [] : ['淮安市', '绍兴市'],
          interpretation: '出生地在淮安，祖籍在绍兴' }
        else if (query === tunnel) result = { intent: 'resolve', selectedIds: select(['外滩观光隧道']), nextQueries: final ? [] : ['外滩观光隧道'] }
        else result = { intent: 'resolve', selectedIds: [999], nextQueries: [] }
      }
      yield { type: 'text-delta', text: JSON.stringify(result) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } },
  })[name])
  const point = (name, location) => ({ name, location, type: '风景名胜;景点' })
  const pois = {
    [hometown]: [point('周恩来像', '116.42,39.95')],
    周恩来纪念馆: [point('周恩来纪念馆', '119.15,33.52')],
    外滩观光隧道: [point('外滩观光隧道', '121.49,31.24')],
    外白渡桥: [point('外白渡桥', '121.49,31.25')],
  }
  const areas = {
    淮安市: [{ name: '淮安市', level: 'city', adcode: '320800', center: '119.11,33.55' }],
    绍兴市: [{ name: '绍兴市', level: 'city', adcode: '330600', center: '120.58,30.05' }],
  }
  const service = createPlaceService({ keyFile, env: {}, aliasFile: join(dir, 'aliases.json'), rewrite: rewriter, fetchImpl: async url => {
    assert.equal(url.hostname, 'restapi.amap.com')
    const query = url.searchParams.get('keywords')
    const district = url.pathname === '/v3/config/district'
    calls.push({ query, district })
    return Response.json(district ? { status: '1', districts: areas[query] ?? [] } : { status: '1', pois: pois[query] ?? [] })
  } })
  const run = query => service.search({ query, enhanced: true, ai: true }, undefined, true)
  const home = await run(hometown)
  assert.deepEqual(home.results.map(row => row.name), ['淮安市', '绍兴市'])
  assert.ok(home.results.every(row => row.source.id === 'amap' && row.match_kind === 'semantic'))
  assert.equal(home.ai.review, 2)
  assert.ok(reviews[0].observations.some(row => row.name === '周恩来纪念馆'))
  assert.ok(reviews[1].observations.some(row => row.name === '淮安市'))
  assert.ok(calls.some(row => row.query === '淮安市' && row.district))
  assert.equal(home.ai.interpretation, '出生地在淮安，祖籍在绍兴')
  assert.deepEqual((await run(tunnel)).results.map(row => row.name), ['外滩观光隧道'])
  const unresolved = await run(unknown)
  assert.equal(unresolved.unresolved, true)
  assert.deepEqual(unresolved.results, [])
})

test('Amap keeps confirmed and related places when individual overseas lookups fail', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-amap-international-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [{ id: 'amap', type: 'amap', key: 'fixture' }] }))
  const calls = []
  const overseas = {
    '840000000': { id: 'P0001', name: 'Microsoft Headquarters', adcode: '840500001', location: '-122.128,47.64' },
    '250000000': { id: 'P0002', name: 'Eiffel Tower', adcode: '250000001', location: '2.2945,48.8584' },
    '392000000': { id: 'P0003', name: 'Tokyo Tower', adcode: '392000001', location: '139.7454,35.6586' },
  }
  const rawQuery = '请帮我找一下微软在哪儿？'
  let input
  const limits = new Map()
  const rewrite = async ({ query }) => {
    input = query
    return { status: 'used', rewrite: { intent: 'resolve', answers: [
      { name: 'Microsoft Headquarters', query: 'Microsoft, Redmond', country: 'US', where: 'Redmond, Washington' },
    ] } }
  }
  const fetchImpl = async url => {
    const city = url.searchParams.get('city')
    const term = url.searchParams.get('keywords')
    calls.push([url.hostname, term, city])
    if (url.hostname === 'restapi.amap.com') return Response.json({ status: '1', pois: term?.includes('微软')
      ? [{ id: 'B0101', name: '微软大厦', adcode: '110108', location: '116.33,40.0' }]
      : [{ id: 'B0201', name: '开宝寺琉璃塔', location: '114.365,34.817' },
        { id: 'B0202', name: '铁塔景区', location: '114.365,34.818' }] })
    assert.equal(url.hostname, 'sg-restapi.opnavi.com')
    if (limits.has(city)) return Response.json({ status: '0', infocode: limits.get(city) })
    return Response.json({ status: '1', pois: [overseas[city], { id: 'B0001', name: 'Microsoft Headquarters', adcode: '110108', location: '116.33,40.0' }] })
  }
  const service = createPlaceService({ keyFile, env: {}, aliasFile: join(dir, 'aliases.json'), rewrite, fetchImpl })
  const search = (query, ai) => service.search({ query, enhanced: true, ai, language: 'zh' }, undefined, true)
  const microsoft = await search(rawQuery, true)
  assert.equal(input, rawQuery)
  assert.deepEqual(calls.filter(([host]) => host === 'sg-restapi.opnavi.com'), [['sg-restapi.opnavi.com', 'Microsoft, Redmond', '840000000']])
  assert.deepEqual(microsoft.results.filter(row => !row.alternateNameMatch).map(row => [row.name, row.countryCode, row.coordinate_system, row.coordinates]),
    [['Microsoft Headquarters', 'US', 'WGS84', [-122.128, 47.64]]])
  assert.deepEqual(microsoft.candidates.filter(row => row.alternateNameMatch).map(row => row.name), ['微软大厦'])
  assert.deepEqual((await search('铁塔', false)).results.map(row => row.name), ['Eiffel Tower', 'Tokyo Tower', '开宝寺琉璃塔', '铁塔景区'])
  limits.set('250000000', '10045')
  const partial = await search('铁塔', false)
  assert.deepEqual(partial.pending.map(row => [row.name, row.reason]), [['埃菲尔铁塔', 'amap_overseas_daily_limit']])
  assert.deepEqual(partial.results.map(row => row.name), ['Tokyo Tower', '开宝寺琉璃塔', '铁塔景区'])
  limits.set('840000000', '10044')
  const limited = await search(rawQuery, true)
  assert.deepEqual(limited.results.map(row => [row.name, row.alternateNameMatch]), [['微软大厦', true]])
  assert.deepEqual(limited.pending.map(row => [row.country, row.reason]), [['US', 'amap_account_daily_limit']])
})

test('plain domestic and overseas names show map results without a model; descriptions call it first', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-adaptive-place-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [{ id: 'amap', type: 'amap', key: 'test' }] }))
  const events = []
  const service = createPlaceService({ keyFile, env: {}, aliasFile: join(dir, 'aliases.json'),
    rewrite: async ({ query }) => {
      events.push(['model', query])
      return { status: 'used', rewrite: { intent: 'resolve', answers: [{ name: 'Burj Khalifa', query: 'Burj Khalifa', country: 'AE' }] } }
    },
    fetchImpl: async url => {
      const query = url.searchParams.get('keywords')
      events.push(['map', query, url.hostname])
      const places = {
        云河公园: { id: 'B001', name: '云河公园', location: '114.37,30.56' },
        'Tokyo Tower': { id: 'P001', name: 'Tokyo Tower', adcode: '392000001', location: '139.745,35.659' },
        'Burj Khalifa': { id: 'P002', name: 'Burj Khalifa', adcode: '784000001', location: '55.274,25.197' },
        'Central Park': { id: 'P003', name: 'Central Park', adcode: '840000001', location: '-73.97,40.78' },
        'Central Park attractions': { id: 'P004', name: 'Central Park Conservatory Garden', adcode: '840000001', location: '-73.96,40.79' },
      }
      return Response.json({ status: '1', pois: places[query] ? [places[query]] : [] })
    },
  })
  const search = (query, extra = {}) => service.search({ query, enhanced: true, ai: true, ...extra }, undefined, true,
    (rows, detail) => events.push(detail?.searchStage ? ['stage', detail.searchStage] : ['preview', rows.map(row => row.name)]))
  const domestic = await search('云河公园')
  assert.equal(domestic.results[0]?.name, '云河公园')
  assert.equal(domestic.ai, undefined)
  assert.equal(events.filter(([event, query]) => event === 'map' && query === '云河公园').length, 1)
  assert.ok(events.some(([event, names]) => event === 'preview' && names.includes('云河公园')))
  const overseas = await search('东京铁塔')
  assert.equal(overseas.results[0]?.countryCode, 'JP')
  assert.equal(overseas.ai, undefined)
  const park = await search('纽约中央公园')
  assert.deepEqual(park.results.map(row => row.name), ['Central Park', 'Central Park Conservatory Garden'])
  assert.equal(park.relatedPlaces[0]?.countryCode, 'US')
  assert.equal(events.filter(([event]) => event === 'model').length, 0)
  events.length = 0
  const described = await search('迪拜最高的塔')
  assert.deepEqual(events.slice(0, 2), [['stage', 'ai'], ['model', '迪拜最高的塔']])
  assert.equal(described.results[0]?.countryCode, 'AE')
  assert.ok(events.some(([event, term, domain]) => event === 'map' && term === 'Burj Khalifa' && domain === 'sg-restapi.opnavi.com'))
  events.length = 0
  const suggestions = await search('铁塔', { suggest: true, language: 'zh' })
  assert.deepEqual(suggestions.results.slice(0, 2).map(row => row.name), ['埃菲尔铁塔', '东京铁塔'])
  assert.ok(events.every(([, , host]) => host !== 'sg-restapi.opnavi.com'))
  await search('迪拜最高的塔', { suggest: true })
  await search('迪拜最高的塔', { ai: false })
  await search('迪拜最高的塔', { page: 2 })
  assert.equal(events.filter(([event]) => event === 'model').length, 0)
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

test('domestic recommendations retain located places and retry descriptive map queries', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-domestic-recommendation-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [{ id: 'amap', type: 'amap', key: 'fixture' }] }))
  const rewrite = async () => ({ status: 'used', rewrite: { intent: 'resolve', answerKind: 'recommendation',
    regionHint: { countryCode: 'CN', city: '武汉市' }, answers: [
      { name: '晴川阁', query: '晴川阁 武汉汉阳区长江边', country: 'CN' },
      { name: '堤角公园', query: '堤角公园 湖北省武汉市江岸区', country: 'CN' },
    ] } })
  rewrite.review = async () => ({ rewrite: { selectedIds: [], nextQueries: [], intent: 'resolve' } })
  const calls = []
  let limited = true
  const service = createPlaceService({ keyFile, env: {}, aliasFile: join(dir, 'aliases.json'), rewrite, fetchImpl: async url => {
    assert.equal(url.hostname, 'restapi.amap.com')
    const query = url.searchParams.get('keywords')
    calls.push(query)
    if (query === '堤角公园 湖北省武汉市江岸区' && limited) {
      limited = false
      return Response.json({ status: '0', infocode: '10021', info: 'CUQPS_HAS_EXCEEDED_THE_LIMIT' })
    }
    const pois = query === '晴川阁' ? [{ id: 'B001', name: '晴川阁(暂停开放)', cityname: '武汉市', adname: '汉阳区', adcode: '420105', location: '114.284786,30.555551' }]
      : query === '堤角公园' ? [{ id: 'B002', name: query, cityname: '武汉市', adname: '江岸区', adcode: '420102', location: '114.338385,30.661590' }] : []
    return Response.json({ status: '1', pois })
  } })
  const result = await service.search({ query: '武汉有哪些适合散步的地方', enhanced: true, ai: true }, undefined, true)
  assert.deepEqual(result.results.map(row => row.name), ['晴川阁(暂停开放)', '堤角公园'])
  assert.ok(result.results.every(row => row.coordinates?.length === 2 && row.source.id === 'amap'))
  assert.deepEqual(result.pending, [])
  assert.ok(calls.includes('晴川阁') && calls.includes('堤角公园'))
})

test('status suffix matches work for short names while preserving locality and numbered identities', () => {
  const row = { name: '晴川阁(暂停开放)', city: '武汉市', district: '汉阳区', regionLabel: '湖北省 · 武汉市 · 汉阳区', countryCode: 'CN' }
  assert.equal(rewrittenTerm(row, { canonicalQueries: ['晴川阁'] }), '晴川阁')
  assert.equal(rewrittenTerm(row, { canonicalQueries: ['湖北省武汉市汉阳区晴川阁'] }), '湖北省武汉市汉阳区晴川阁')
  assert.equal(rewrittenTerm(row, { canonicalQueries: ['江苏省南京市晴川阁'] }), undefined)
  assert.equal(rewrittenTerm({ ...row, name: '晴川阁(停车场)' }, { canonicalQueries: ['晴川阁'] }), undefined)
  assert.equal(rewrittenTerm({ ...row, name: '晴川阁(2号楼)' }, { canonicalQueries: ['晴川阁'] }), undefined)
})
