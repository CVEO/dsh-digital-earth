import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createPlaceService } from '../src/host/place-search.js'

test('nearby analysis keeps independently sourced evidence and partial results', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-nearby-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(keyFile, JSON.stringify({ selected: 'amap', providers: [{ id: 'amap', type: 'amap', key: 'fixture' }] }))
  const overpassQueries = []
  let allowOsm = true
  const service = createPlaceService({ keyFile, env: {}, fetchImpl: async url => {
    url = new URL(url)
    if (url.hostname === 'ovp.dresel.systems') {
      overpassQueries.push(url.searchParams.get('data'))
      if (!allowOsm) return new Response('', { status: 503 })
      return Response.json({ elements: [{ type: 'way', id: 5, center: { lat: 30.551, lon: 114.4 }, tags: { landuse: 'industrial' } },
        { type: 'node', id: 6, lat: 30.55, lon: 113.0, tags: { man_made: 'wastewater_plant' } }] })
    }
    assert.equal(url.hostname, 'restapi.amap.com')
    assert.match(url.pathname, /\/place\/(around|polygon)$/)
    const term = url.searchParams.get('keywords')
    if (!term) {
      assert.match(url.searchParams.get('types'), /^\d{6}(?:\|\d{6})*$/)
      if (url.pathname.endsWith('/around')) assert.equal(url.searchParams.get('sortrule'), 'distance')
    }
    if (term === '排污口') return new Response('', { status: 429 })
    return Response.json({ status: '1', pois: term === '污水处理厂'
      ? [{ name: '某污水处理厂', id: 'B00001', location: '114.401,30.551', type: '污水处理厂' }] : [] })
  } })
  async function request(scope) {
    const body = { mode: 'nearbyAnalysis', provider: 'amap', language: 'zh', ...scope }
    const req = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST', headers: { 'x-dsh-panel': '1' } })
    let status, data
    await service.handle(req, { writeHead: code => { status = code }, end: output => { data = JSON.parse(output) } })
    return { status, ...data }
  }
  const circle = { center: [114.4, 30.55], radius: 1000 }
  const first = await request(circle)
  assert.equal(first.status, 200)
  assert.deepEqual(first.sources, { amap: { status: 'partial', count: 1 }, osm: { status: 'ok', count: 1 } })
  assert.equal(first.rows.length, 2)
  assert.ok(first.rows.every(row => row.meters <= 1000 && (row.bearing === null || row.bearing >= 0 && row.bearing < 360)))
  assert.equal(first.rows.find(row => row.source === 'osm').sourceUrl, 'https://www.openstreetmap.org/way/5')
  assert.match(overpassQueries[0], /\(30\.54\d+,114\.38\d+,30\.55\d+,114\.41\d+\)/)
  const invalid = await request({ center: circle.center, radius: 999999 })
  assert.equal(invalid.status, 400)
  assert.equal(overpassQueries.length, 1)
  allowOsm = false
  const rect = await request({ ring: [[114.39, 30.54], [114.42, 30.54], [114.42, 30.56], [114.39, 30.56]] })
  assert.equal(rect.status, 200)
  assert.equal(rect.sources.osm.status, 'unavailable')
  assert.match(overpassQueries[1], /poly:"30\.54 114\.39/)
})
