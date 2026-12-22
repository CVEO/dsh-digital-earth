import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { canLocate } from '../src/client/ui/place-results.js'
import { createPlaceService } from '../src/host/place-search.js'

test('Amap verifies short town names and keeps history separate from a supported spelling correction', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'earth-town-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const keyFile = join(directory, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ providers: [{ id: 'amap', type: 'amap', key: 'fixture' }] }))
  const locality = ['广东省', '江门市', '新会区']
  const office = { name: '睦洲镇人民政府', location: '113.162044,22.452464', adcode: '440705',
    pname: locality[0], cityname: locality[1], adname: locality[2], type: '政府机构及社会团体;政府机关;乡镇级政府及事业单位' }
  const geocoded = (name, [province, city, district], adcode, location) =>
    ({ formatted_address: [province, city, district, name].join(''), province, city, district, adcode, location, level: '乡镇' })
  const towns = { 睦洲镇: '440705', 白藤镇: '440705' }
  let modelCalls = 0
  let failGeocoding = false
  const svc = createPlaceService({ keyFile, env: {}, rewrite: async () => {
    modelCalls++
    return { status: 'fallback', reason: 'unavailable' }
  }, fetchImpl: async url => {
    assert.equal(url.hostname, 'restapi.amap.com')
    const term = url.searchParams.get('keywords') ?? ''
    if (url.pathname.endsWith('/inputtips')) return Response.json({ status: '1', tips: term === '白滕'
      ? [{ name: '白藤镇', district: '广东省江门市新会区', adcode: '440705' }] : [] })
    if (url.pathname.endsWith('/district')) return Response.json({ status: '1', districts: towns[term]
      ? [{ name: term, adcode: towns[term], center: '113.229377,22.429827', level: 'street' }] : [] })
    if (url.pathname.endsWith('/geo')) {
      const address = url.searchParams.get('address')
      const result = address.endsWith('梅城镇')
        ? [geocoded('梅城镇', ['浙江省', '杭州市', '建德市'], '330182', '119.5,29.5')]
        : Object.keys(towns).filter(town => address.endsWith(town))
          .map(town => geocoded(town, locality, '440705', '113.159424,22.457142'))
      return Response.json({ status: '1', geocodes: failGeocoding ? [] : result })
    }
    return Response.json({ status: '1', pois: /睦[洲州]/u.test(term) ? [office] : [] })
  } })
  const search = query => svc.search({ query, enhanced: true, ai: true, provider: 'amap' }, undefined, true)
  const clear = await search('睦洲')
  assert.deepEqual(clear.results.slice(0, 2).map(r => r.name), ['睦洲镇', '睦洲镇人民政府'])
  assert.ok(canLocate(clear.results[0]))
  assert.ok(clear.results[0].lon < 113.16, 'the township boundary point must not be used as a town anchor')
  const ambiguous = await search('睦州')
  assert.deepEqual(ambiguous.results.slice(0, 2).map(r => r.locality_match), ['historical', 'correction'])
  assert.ok(ambiguous.results.slice(0, 2).every(canLocate))
  assert.match(ambiguous.results[0].sourceUrl, /jiande\.gov\.cn/)
  assert.equal((await search('江门市新会区睦州')).results[0].name, '睦洲镇')
  const suggested = (await search('白滕')).results[0]
  assert.equal(suggested.name, '白藤镇')
  assert.equal(suggested.locality_match, 'correction')
  assert.ok(canLocate(suggested))
  failGeocoding = true
  const fallback = (await search('睦洲镇')).results[0]
  assert.ok(canLocate(fallback))
  assert.equal(fallback.reference_point, 'town_office')
  assert.equal(modelCalls, 0)
})
