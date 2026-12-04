import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseAmapReverse, parseNominatimReverse } from '../src/host/reverse-geocode.js'
import { createPlaceHandler } from '../src/host/place-search.js'

async function isolatedKeyFile(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-reverse-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'providers.json')
  await writeFile(
    keyFile,
    JSON.stringify({
      version: 1,
      providers: [
        { id: 'amap', type: 'amap', enabled: true, builtin: true, proxy: 'direct', url: 'https://restapi.amap.com/v3/place/text', key: 'amap-key-12345678' },
        { id: 'nominatim', type: 'nominatim', enabled: true, builtin: true, proxy: 'direct', url: 'https://nominatim.openstreetmap.org/search' },
      ],
    }),
  )
  return { keyFile, sourceFile: join(dir, 'sources.json') }
}

test('parseAmapReverse prioritizes containing AOI, then building, then nearest POI', () => {
  const fromAoi = parseAmapReverse({
    status: '1',
    regeocode: {
      formatted_address: '香港特别行政区湾仔区港湾道18号',
      addressComponent: { province: '香港特别行政区', district: '湾仔区', township: '湾仔', streetNumber: { street: '港湾道', number: '18号' }, building: { name: [] } },
      aois: [{ name: '中环广场', distance: '0' }],
      pois: [{ name: '某咖啡店', distance: '12' }],
    },
  })
  assert.equal(fromAoi.name, '中环广场')
  assert.equal(fromAoi.distanceM, 0)
  assert.match(fromAoi.address, /港湾道18号/)

  const fromPoi = parseAmapReverse({
    status: '1',
    regeocode: {
      formatted_address: '广东省深圳市南山区深南大道',
      addressComponent: { city: '深圳市', district: '南山区' },
      aois: [],
      pois: [{ name: '远处广场', distance: '85' }, { name: '腾讯滨海大厦', distance: '14' }],
    },
  })
  assert.equal(fromPoi.name, '腾讯滨海大厦')
  assert.equal(fromPoi.distanceM, 14)
})

test('parseNominatimReverse extracts clean building/POI name and concise address', () => {
  const parsed = parseNominatimReverse({
    name: 'Marina Bay Sands',
    display_name: 'Marina Bay Sands, 10, Bayfront Avenue, Marina Bay, Downtown Core, Central, 018956, Singapore',
    address: { tourism: 'Marina Bay Sands', road: 'Bayfront Avenue', house_number: '10', suburb: 'Marina Bay', city: 'Singapore' },
  })
  assert.equal(parsed.name, 'Marina Bay Sands')
  assert.match(parsed.address, /Bayfront Avenue 10/)
})

test('createPlaceHandler mode=reverse converts WGS84->GCJ02 for China/HK and uses Nominatim outside', async (t) => {
  const seen = []
  const { keyFile, sourceFile } = await isolatedKeyFile(t)
  const handler = createPlaceHandler({
    env: {},
    keyFile,
    sourceFile,
    fetchImpl: async (url) => {
      const parsed = new URL(url)
      seen.push({ host: parsed.host, pathname: parsed.pathname, query: Object.fromEntries(parsed.searchParams) })
      if (parsed.host === 'api.openstreetmap.org') {
        return Response.json({ elements: [] })
      }
      if (parsed.host === 'restapi.amap.com') {
        return Response.json({
          status: '1',
          regeocode: {
            formatted_address: '香港特别行政区湾仔区',
            addressComponent: { district: '湾仔区', streetNumber: { street: '港湾道', number: '18号' } },
            aois: [{ name: '中环广场', distance: '0' }],
            pois: [],
          },
        })
      }
      return Response.json({
        name: 'Marina Bay Sands',
        display_name: 'Marina Bay Sands, Bayfront Avenue, Singapore',
        address: { road: 'Bayfront Avenue', city: 'Singapore' },
      })
    },
    now: (() => { let clk = Date.now() + 50000; return () => { clk += 5000; return clk } })(),
  })

  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`

  const hkRes = await fetch(origin, {
    method: 'POST',
    headers: { 'x-dsh-panel': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'reverse', lon: 114.1735, lat: 22.2797, language: 'zh' }),
  })
  assert.equal(hkRes.status, 200)
  const hkBody = await hkRes.json()
  assert.equal(hkBody.place.name, '中环广场')
  assert.equal(hkBody.place.providerType, 'amap')
  // WGS84 -> GCJ02 shifts HK coordinates slightly eastward/southward.
  const amapReq = seen.find((s) => s.host === 'restapi.amap.com')
  const [sentLon, sentLat] = amapReq.query.location.split(',').map(Number)
  assert.ok(Math.abs(sentLon - 114.1735) > 0.001)
  assert.ok(Math.abs(sentLat - 22.2797) > 0.001)

  const sgRes = await fetch(origin, {
    method: 'POST',
    headers: { 'x-dsh-panel': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'reverse', lon: 103.8603, lat: 1.2834, language: 'en' }),
  })
  assert.equal(sgRes.status, 200)
  const sgBody = await sgRes.json()
  assert.equal(sgBody.place.name, 'Marina Bay Sands')
  assert.equal(sgBody.place.providerType, 'nominatim')
  assert.ok(seen.some((s) => s.host === 'nominatim.openstreetmap.org' && s.pathname === '/reverse'))
})

test('reverse geocode automatically falls back to Nominatim when Amap returns 10045 in HK', async (t) => {
  const { keyFile, sourceFile } = await isolatedKeyFile(t)
  const handler = createPlaceHandler({
    env: {},
    keyFile,
    sourceFile,
    fetchImpl: async (url) => {
      const parsed = new URL(url)
      if (parsed.host === 'api.openstreetmap.org') {
        return Response.json({ elements: [] })
      }
      if (parsed.host === 'restapi.amap.com') {
        return Response.json({ status: '0', info: 'USER_ABROAD_DAILY_QUERY_OVER_LIMIT', infocode: '10045' })
      }
      return Response.json({
        name: 'Kowloon Hospital Building',
        display_name: 'Kowloon Hospital Building, Kowloon Tsai, Hong Kong',
        address: { road: 'Argyle Street', suburb: 'Kowloon Tsai', city: 'Hong Kong' },
      })
    },
    now: (() => { let clk = Date.now() + 80000; return () => { clk += 5000; return clk } })(),
  })

  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`

  const res = await fetch(origin, {
    method: 'POST',
    headers: { 'x-dsh-panel': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'reverse', lon: 114.183841, lat: 22.328941, language: 'zh' }),
  })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.place.name, 'Kowloon Hospital Building')
  assert.equal(body.place.providerType, 'nominatim')
})

import { parseOsmMapBuildings, matchBuildingAt } from '../src/host/building-lookup.js'

test('building-lookup matches tallest/named building polygon matching height over adjacent low podium', () => {
  const buildings = parseOsmMapBuildings({
    elements: [
      { type: 'node', id: 1, lon: 114.1835, lat: 22.3286 },
      { type: 'node', id: 2, lon: 114.1842, lat: 22.3286 },
      { type: 'node', id: 3, lon: 114.1842, lat: 22.3292 },
      { type: 'node', id: 4, lon: 114.1835, lat: 22.3292 },
      { type: 'node', id: 5, lon: 114.1837, lat: 22.3288 },
      { type: 'node', id: 6, lon: 114.1840, lat: 22.3288 },
      { type: 'node', id: 7, lon: 114.1840, lat: 22.3291 },
      { type: 'node', id: 8, lon: 114.1837, lat: 22.3291 },
      { type: 'way', id: 100, nodes: [1, 2, 3, 4, 1], tags: { building: 'yes', 'building:levels': '2' } },
      { type: 'way', id: 200, nodes: [5, 6, 7, 8, 5], tags: { building: 'apartments', name: '9 College Road', 'building:levels': '22' } },
    ],
  })
  assert.equal(buildings.length, 2)
  const hit = matchBuildingAt(buildings, 114.183841, 22.328941, 60)
  assert.equal(hit.name, '9 College Road')
  assert.equal(hit.levels, 22)
  assert.equal(hit.ring.length, 5)
  assert.equal(hit.relation, 'contains')
  const adjacent = matchBuildingAt(buildings, 114.18423, 22.329, 60)
  assert.equal(adjacent.relation, 'nearby')
  assert.ok(adjacent.distanceM > 0)
})
