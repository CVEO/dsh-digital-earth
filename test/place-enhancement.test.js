import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createPlaceService } from '../src/host/place-search.js'

const claim = value => ({ rank: 'normal', mainsnak: { datavalue: { value } } })
const entity = (name, parent, coordinate, prominence) => ({
  labels: { 'zh-hans': { value: name } },
  claims: { P131: [claim({ id: parent })], P625: [claim({ longitude: coordinate[0], latitude: coordinate[1], globe: 'http://www.wikidata.org/entity/Q2' })] },
  sitelinks: Object.fromEntries(Array.from({ length: prominence }, (_, i) => [`${i}wiki`, {}])),
})
const wiki = {
  Q35525: entity('白宫', 'Q61', [-77.03, 38.89], 120), Q844124: entity('白宫', 'Q649', [37.57, 55.75], 35),
  Q12495: entity('哈利法塔', 'Q612', [55.27, 25.19], 100),
  Q79: { claims: { P297: [claim('EG')] } },
  Q2583681: entity('大埃及博物馆', 'Q30832', [31.12, 29.99], 45),
  Q6373: entity('大英博物馆', 'Q84', [-0.126944, 51.519444], 130),
  Q1491: entity('拉巴斯', 'Q272784', [-68.15, -16.5], 80),
  Q214215: entity('拉巴斯', 'Q46508', [-110.31, 24.14], 30),
  Q750: { claims: { P297: [claim('BO')] } },
  Q11259: entity('时报广场', 'Q11299', [-73.9855, 40.758], 160),
  Q11299: { labels: { zh: { value: '曼哈顿' } }, claims: { P131: [claim({ id: 'Q60' })] } },
  Q815182: entity('东湖', 'Q11746', [114.405, 30.554], 12),
  Q90002: entity('湖心岛', 'Q11746', [114.40, 30.56], 0),
  Q90003: { labels: { 'zh-hans': { value: '无坐标地点' } } },
  Q11746: { labels: { zh: { value: '武汉市' } }, claims: { P131: [claim({ id: 'Q148' })] } },
  Q148: { labels: { zh: { value: '中华人民共和国' } }, claims: { P297: [claim('CN')] } },
  Q851042: entity('东湖', 'Q90001', [112.8, 26.8], 24),
  Q83101: entity('台北101', 'Q1867', [121.56472, 25.03361], 147),
}
wiki.Q2583681.claims.P17 = [claim({ id: 'Q79' })]
wiki.Q1491.claims.P17 = [claim({ id: 'Q750' })]
wiki.Q815182.claims.P17 = [claim({ id: 'Q148' })]
wiki.Q815182.claims.P131 = [claim({ id: 'Q11746' }), claim({ id: 'Q148' })]
wiki.Q815182.claims.P527 = ['Q90002', 'Q90003', 'Q815182'].map(id => claim({ id }))
for (const id of ['Q1491', 'Q214215']) wiki[id].labels.en = { value: 'La Paz' }

test('enhanced text lookup shares ranking, context and local aliases through the host', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-enhancement-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [
    { id: 'amap', type: 'amap', key: 'fixture-key' },
    { id: 'tianditu', type: 'tianditu', key: 'fixture-tk' },
    { id: 'wikidata', type: 'wikidata', enabled: true },
    { id: 'photon', type: 'photon', enabled: true },
    { id: 'nominatim', type: 'nominatim', enabled: true },
  ] }))
  const requests = []
  const queryTerms = []
  let amapOnline = true
  let wikidataOnline = true
  let now = Date.now()
  const service = createPlaceService({ keyFile, aliasFile: join(dir, 'aliases.json'), env: {}, sourceOnly: false, now: () => now, fetchImpl: async url => {
    requests.push(url.hostname)
    if (url.hostname === 'api.tianditu.gov.cn') return new Response(null, { status: 418 })
    if (url.hostname === 'nominatim.openstreetmap.org') return Response.json([
      { name: '铁塔', display_name: '铁塔, 河南', lon: '115.6', lat: '34.4', address: { city: '商丘市', country_code: 'cn' } },
    ])
    if (url.hostname.endsWith('.wikipedia.org')) {
      const titles = url.searchParams.get('titles')?.split('|') ?? []
      return Response.json({ query: {
        redirects: titles.filter(title => /时代广场/u.test(title)).map(from => ({ from, to: '時代廣場' })),
        pages: [{ title: '時代廣場', pageprops: { wikibase_item: 'Q11259' } }],
      } })
    }
    if (url.hostname === 'www.wikidata.org') {
      if (!wikidataOnline) return new Response(null, { status: 429 })
      if (url.searchParams.get('action') === 'wbgetentities') return Response.json({ entities: wiki })
      const term = url.searchParams.get('search')
      queryTerms.push(term)
      const ids = { 白宫: ['Q844124', 'Q35525'], 哈利法塔: ['Q12495'], 大不列颠博物馆: ['Q6373'],
        拉巴斯: ['Q1491', 'Q214215'], 'La Paz': ['Q1491', 'Q214215'], Bolivia: ['Q750'], Egypt: ['Q79'], 埃及博物馆: ['Q2583681'],
        台北101: ['Q83101'], 东湖: ['Q851042', 'Q815182'] }[term] ?? []
      return Response.json({ search: ids.map(id => ({ id, match: { text: term } })) })
    }
    if (!amapOnline) return new Response(null, { status: 503 })
    const term = url.searchParams.get('keywords')
    queryTerms.push(term)
    const towerPark = { name: '铁塔公园-铁塔', location: '114.3701,34.8162', adcode: '410203' }
    if (url.pathname.endsWith('/inputtips')) return Response.json({ status: '1', tips: term === '铁塔' ? [towerPark]
      : term === '无效地名' ? [{ name: term }, { name: '无效地名公园', location: '112,30' }] : [
      { name: '大不列颠博物馆', location: '105.2,30.5', adcode: '510923' },
    ] })
    if (term === '自由女神像') return Response.json({ status: '1', pois: [
      { name: term, type: '风景名胜', location: '116.28,39.81', adcode: '110106' },
    ] })
    const pois = term === '铁塔' ? [towerPark]
      : term === '纽约时代广场' ? [{ name: term, pname: '江苏省', cityname: '南通市', address: '纽约大道', adcode: '320600', location: '120.90,31.98' }]
      : term === '东湖' ? [{ name: term, pname: '湖北省', cityname: '武汉市', adcode: '420111', location: '114.417,30.56' }]
      : term === '东湖听涛景区' ? [{ name: term, cityname: '武汉市', location: '114.377,30.564' }]
      : term === '东湖磨山景区' ? [{ name: term, cityname: '武汉市', location: '114.413,30.549' }]
      : term === '东湖吹笛景区' ? [{ name: '吹笛景区', cityname: '武汉市', location: '114.446,30.519' }]
      : term === '落雁景区' ? [{ name: term, cityname: '武汉市', location: '114.435,30.56' }]
      : term === '东湖梨园' ? [{ name: '东湖生态旅游风景区梨园', cityname: '武汉市', location: '114.376,30.571' }]
      : term === '梨园' ? [{ name: '梨园', cityname: '北京市', location: '116.663,39.88' }]
      : term === '赤山' ? [{ name: '赤山', cityname: '石家庄市', location: '114.54,38.23' }]
      : term === '赤山景区' ? [
        { name: '石岛赤山风景区', cityname: '威海市', location: '122.42,36.89' },
        { name: '石岛赤山风景区停车场', cityname: '威海市', location: '122.43,36.89' },
      ]
      : term === '故宫博物院' ? [{ name: term, adcode: '110101', location: '116.397036,39.917841' }]
      : term === '武汉大学信息学部1号教学楼' ? [{ name: term, adcode: '420111', location: '114.361309,30.526473' }]
      : term === '武汉大学星湖综合实验大楼' ? [{ name: '星湖综合实验大楼', cityname: '武汉市', adname: '洪山区', adcode: '420111', location: '114.355951,30.527385' }]
      : [{ name: term === '白宫' ? term : '哈尔滨迪拜宾馆', type: '住宿服务', adcode: '230102', location: '126.63,45.75' }]
    return Response.json({ status: '1', count: '2', pois })
  } })
  const enhanced = options => service.search({ ...options, enhanced: true }, undefined, true)
  const search = query => enhanced({ query, language: 'zh' })
  const whiteHouse = await search('白宫')
  assert.equal(whiteHouse.results[0].wikidata_id, 'Q35525')
  assert.ok(whiteHouse.results.some(row => row.wikidata_id === 'Q844124'))
  assert.equal((await search('莫斯科白宫')).results[0].wikidata_id, 'Q844124')
  assert.equal((await search('迪拜哈利法塔')).results[0].wikidata_id, 'Q12495')
  const suggest = (query, provider = 'amap') => enhanced({ query, provider, language: 'zh', suggest: true })
  queryTerms.length = 0
  const punctuated = await search('拉巴斯、')
  assert.deepEqual(punctuated.results.map(row => row.wikidata_id), ['Q1491', 'Q214215'])
  assert.deepEqual(queryTerms, ['拉巴斯', '拉巴斯'])
  assert.deepEqual(await search('拉巴斯'), punctuated)
  assert.deepEqual(await search(' “拉巴斯”，。 '), punctuated)
  assert.deepEqual(await search('拉巴斯.'), punctuated)
  assert.deepEqual(await search('拉巴斯...！'), punctuated)
  const suggestionsWithPunctuation = await suggest('拉巴斯！？')
  assert.equal(suggestionsWithPunctuation.results[0].wikidata_id, 'Q1491')
  assert.deepEqual(await suggest('拉巴斯'), suggestionsWithPunctuation)
  const qualified = await search('La Paz, Bolivia，')
  assert.deepEqual(qualified.results.map(row => row.wikidata_id), ['Q1491'])
  for (const query of ["St. John's", 'Washington, D.C.', 'Westward Ho!', '香格里拉（云南）', 'Sainte-Anne', '阿尔伯特·公园', '拉巴斯、白宫']) {
    await service.search({ query, singleProvider: true })
    assert.equal(queryTerms.at(-1), query)
  }
  requests.length = 0
  assert.equal((await suggest('白宫')).results[0].wikidata_id, 'Q35525')
  assert.equal((await suggest('自由女神像')).results[0].wikidata_id, 'Q9202')
  assert.ok(!requests.includes('nominatim.openstreetmap.org'))
  assert.equal((await search('自由女神像')).results[0].wikidata_id, 'Q9202')
  requests.length = 0
  const suggestions = await suggest('大不列颠博物馆')
  assert.equal(suggestions.results[0].wikidata_id, 'Q6373')
  assert.ok(suggestions.results.some(row => row.source.id === 'amap'))
  assert.deepEqual([...new Set(requests)].sort(), ['restapi.amap.com', 'www.wikidata.org'])
  requests.length = 0
  assert.equal((await suggest('大不列颠博物馆', 'nominatim')).results[0].wikidata_id, 'Q6373')
  assert.deepEqual(requests, [])

  for (const lookup of [search, suggest]) {
    const towers = (await lookup('铁塔、')).results
    assert.deepEqual(towers.slice(0, 3).map(row => row.wikidata_id), ['Q243', 'Q183536', 'Q1561904'])
    assert.equal(towers[2].match_text, '铁塔')
    assert.equal(towers[0].match_kind, 'fragment')
    assert.ok(towers.some(row => row.name === '铁塔公园-铁塔'))
    assert.equal((await lookup('埃菲尔')).results[0].wikidata_id, 'Q243')
    const churches = (await lookup('圣母')).results
    assert.equal(churches[0].wikidata_id, 'Q2981')
    assert.ok(churches.some(row => row.wikidata_id === 'Q206823' && row.match_text === '兰斯圣母院'))
    assert.deepEqual((await lookup('巴黎圣母')).results.map(row => row.wikidata_id), ['Q2981'])
    assert.deepEqual((await lookup('开封铁塔')).results.map(row => row.wikidata_id), ['Q1561904'])
  }
  const osmTowers = await enhanced({ query: '铁塔', provider: 'nominatim', candidatePool: true, pageSize: 2 })
  assert.deepEqual(osmTowers.results.map(row => row.wikidata_id), ['Q243', 'Q183536'])
  assert.ok(osmTowers.candidates.some(row => row.name === '铁塔' && row.city === '商丘市'))
  assert.deepEqual((await search('纽约时代广场')).results.map(row => row.wikidata_id), ['Q11259'])
  assert.equal((await search('台北101')).results[0].wikidata_id, 'Q83101')
  const lakes = (await search('东湖')).results
  assert.equal(lakes[0].source.id, 'amap')
  assert.equal(lakes[0].city, '武汉市')
  assert.equal(lakes.filter(row => row.regionLabel?.includes('武汉')).length, 1)
  assert.ok(!lakes.some(row => row.detail?.includes('中华人民共和国')))
  assert.deepEqual(lakes[0].children.map(row => row.name), ['听涛景区', '磨山景区', '东湖绿道', '落雁景区', '吹笛景区', '郭郑湖', '汤菱湖'])
  assert.equal(lakes[1].children, undefined)
  assert.deepEqual(lakes[0].childIds, ['Q90002', 'Q90003'])
  assert.equal((await search('听涛东湖')).results[0].name, '东湖听涛景区')
  const liyuanName = '东湖生态旅游风景区梨园'
  const liyuan = (await search('梨园')).results
  assert.ok(liyuan.slice(0, 3).some(row => row.name === liyuanName && row.match_kind === 'alias'))
  assert.ok(liyuan.some(row => row.city === '北京市'))
  assert.equal((await suggest('梨园')).results[0].name, liyuanName)
  assert.equal((await enhanced({ query: '梨园', nearby: [114.37, 30.564] })).results[0].name, liyuanName)
  assert.equal((await enhanced({ query: '梨园', nearby: [116.66, 39.88] })).results[0].city, '北京市')
  for (const [query, expected] of [['听涛', '东湖听涛景区'], ['磨山', '东湖磨山景区'], ['落雁', '落雁景区'], ['吹笛', '吹笛景区']]) {
    assert.equal((await search(query)).results[0].name, expected)
  }
  assert.deepEqual((await search('赤山')).results.map(row => row.name).sort(), ['赤山', '石岛赤山风景区'].sort())
  assert.ok(!(await search('无效地名')).results.some(row => row.name === '无效地名'))
  assert.equal((await search('小蛮腰')).results[0].wikidata_id, 'Q168400')
  assert.equal((await search('波茨坦勃兰登堡门')).results[0].wikidata_id, 'Q695045')
  assert.deepEqual((await search('故宫博物院')).results.map(row => row.wikidata_id), ['Q2047427'])
  assert.ok((await search('埃及博物馆')).results.some(row => row.wikidata_id === 'Q2583681'))
  assert.ok(!(await search('塔')).results.some(row => row.catalog))
  const building = (await search('星湖楼')).results[0]
  assert.equal(building.name, '星湖综合实验大楼')
  assert.equal(building.match_kind, 'alias')
  assert.equal(building.related[0].name, '武汉大学信息学部')
  assert.equal(building.bounds.length, 4)

  async function action(body) {
    const req = Readable.from([JSON.stringify(body)])
    req.method = 'POST'
    req.headers = { 'x-dsh-panel': '1' }
    let status
    const chunks = []
    await service.handle(req, { writeHead: code => { status = code }, write: line => chunks.push(line), end: line => chunks.push(line) })
    assert.equal(status, 200)
    return chunks.map(line => JSON.parse(line))
  }
  const [children] = await action({ mode: 'children', ids: lakes[0].childIds, language: 'zh' })
  assert.deepEqual(children.results.map(row => [row.name, row.coordinate_system]), [['湖心岛', 'WGS84']])
  const [section] = await action({ mode: 'listedChild', query: lakes[0].children[0].query, language: 'zh' })
  assert.equal(section.located && section.results[0].name, '东湖听涛景区')
  const [sectionRetry] = await action({ mode: 'listedChild', query: lakes[0].children.find(row => row.name === '落雁景区').query, language: 'zh' })
  assert.equal(sectionRetry.located && sectionRetry.results[0].name, '落雁景区')
  const [native, final] = await action({ query: '东湖', enhanced: true, preview: true, language: 'zh' })
  assert.equal(native.preview.results[0].source.id, 'amap')
  assert.deepEqual(final.results, JSON.parse(JSON.stringify(lakes)))
  await action({ mode: 'saveAlias', alias: '集合楼', place: building })
  requests.length = 0
  const saved = (await search('集合楼')).results[0]
  assert.deepEqual(saved.coordinates, building.coordinates)
  assert.equal(saved.saved_alias, '集合楼')
  assert.deepEqual(requests, [])

  await service.search({ query: '测试道路', scope: { mode: 'address' } })
  assert.deepEqual(requests, ['restapi.amap.com'])
  requests.length = 0
  const tianditu = { provider: 'tianditu', query: '武大信部一教', language: 'zh' }
  await assert.rejects(service.search({ ...tianditu, singleProvider: true }), error => error.status === 418 && error.code === 'tiandituBlocked')
  const recovered = await enhanced(tianditu)
  assert.equal(recovered.results[0].name, '武汉大学信息学部1号教学楼')
  assert.equal(recovered.fallback.id, 'amap')
  assert.equal(recovered.fallbackReason, 'tiandituBlocked')
  assert.deepEqual(requests, ['api.tianditu.gov.cn', 'api.tianditu.gov.cn', 'restapi.amap.com'])
  now += 3600001
  wikidataOnline = false
  const unreliable = await suggest('某个远方博物馆')
  assert.deepEqual(unreliable.results, [])
  amapOnline = false
  now += 86400001
  await assert.rejects(search('武大星湖楼'), { code: 'provider' })
})
