import { distanceKm } from './place-routing.js'
import { canonical } from './global-place-search.js'

const categories = [
  ['outfall', /排污口|排放口|排水口|入河排口|雨水排口|污水排口|尾水排口/u],
  ['waste', /污水处理|废水处理|污泥|垃圾填埋|垃圾焚烧|再生水厂|废物处理/u],
  ['farm', /养殖场|养殖基地|水产养殖|渔场|鱼塘|虾塘|养鱼|养虾|养殖合作社|养猪场|养鸡场/u],
  ['water', /水闸|泵站|水坝|堰坝|涵闸|水利|灌渠|排水渠/u],
  ['transport', /桥梁|路口名|公路桥|人行桥|交叉口|交通设施服务|桥$/u],
  ['industrial', /工厂|加工厂|制造|化工|冶炼|电镀|工业|仓储|工矿|产业园/u],
  ['company', /公司企业|有限公司|集团公司/u],
  ['context', /村庄|自然村|村民小组|行政村|街道办事处|住宅区|村$/u],
]
const amapSearches = [
  { types: '170300', pages: 3 }, { types: '170200', pages: 3 },
  { term: '工业园区' }, { types: '190000|150000' }, { types: '120000|140000' },
  { term: '污水处理厂' }, { term: '排污口' }, { term: '养殖场' },
]
const osmFacilities = [
  '[man_made~"^(wastewater_plant|outfall|works|pumping_station)$"]',
  '[landuse~"^(industrial|landfill|aquaculture|fishfarm)$"]', '[building~"^(industrial|warehouse)$"]',
  '[waterway~"^(dam|weir|sluice_gate)$"]', '[aquaculture]', '[water=fishpond]', '[office=company]',
]
const osmContext = [
  '[bridge=yes][highway]', '[place~"^(village|hamlet|neighbourhood)$"]', '[name][building]',
  '[amenity~"^(school|hospital|clinic|community_centre)$"]', '[waterway~"^(river|canal|drain|stream)$"]',
]
const validPoint = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) &&
  Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90
const fromPair = ([lon, lat]) => ({ lon, lat })
const invalid = () => Object.assign(new Error('input'), { status: 400, code: 'input' })

function analysisScope(body) {
  if (validPoint(body.center) && [1000, 3000, 5000].includes(body.radius)) {
    const { center, radius } = body
    const [lon, lat] = center
    const degreesLat = radius / 110500
    const degreesLon = degreesLat / Math.max(0.01, Math.cos(lat * Math.PI / 180))
    const bbox = [Math.max(-90, lat - degreesLat), Math.max(-180, lon - degreesLon),
      Math.min(90, lat + degreesLat), Math.min(180, lon + degreesLon)]
    const selector = Math.abs(lon) + degreesLon >= 180 || Math.abs(lat) >= 89.5
      ? `around:${radius},${lat},${lon}` : bbox.join(',')
    return { center: fromPair(center), scope: { mode: 'around', center, radius }, selector }
  }
  const ring = body.ring
  if (!Array.isArray(ring) || ring.length < 3 || ring.length > 12 || !ring.every(validPoint)) throw invalid()
  const east = Math.max(...ring.map(point => point[0])), west = Math.min(...ring.map(point => point[0]))
  const north = Math.max(...ring.map(point => point[1])), south = Math.min(...ring.map(point => point[1]))
  if (east - west > 1 || north === south || east === west ||
      distanceKm({ lon: west, lat: south }, { lon: east, lat: north }) > 12) throw invalid()
  return { center: { lon: (east + west) / 2, lat: (north + south) / 2 }, scope: { mode: 'polygon', ring },
    selector: `poly:"${ring.map(([lon, lat]) => `${lat} ${lon}`).join(' ')}"` }
}

function evidence(row, group, area) {
  const { center, scope } = area
  const meters = Math.round(1000 * distanceKm(row, center))
  if (scope.mode === 'around' && meters > scope.radius) return null
  const radians = Math.PI / 180, lat = center.lat * radians, target = row.lat * radians
  const delta = (row.lon - center.lon) * radians
  const angle = Math.atan2(Math.sin(delta) * Math.cos(target),
    Math.cos(lat) * Math.sin(target) - Math.sin(lat) * Math.cos(target) * Math.cos(delta))
  return { ...row, group, meters, bearing: meters < 5 ? null : (Math.round(angle / radians) + 360) % 360 }
}

async function osmPlaces(fetch, area, signal, language) {
  const { lon, lat } = area.center
  const asianExtract = lon >= 73 && lon <= 135 && lat >= 18 && lat <= 54
  const url = new URL(asianExtract ? 'https://ovp.dresel.systems/api-as/interpreter' : 'https://overpass.private.coffee/api/interpreter')
  const selectors = filters => filters.map(filter => `nwr${filter}(${area.selector});`).join('')
  url.searchParams.set('data', `[out:json][timeout:7][maxsize:16777216];(${selectors(osmFacilities)});out body center qt 90;(${selectors(osmContext)});out body center qt 100;`)
  const response = await fetch(url, { redirect: 'error', signal,
    headers: { 'User-Agent': 'DSH-Digital-Earth/2.0.1 (+https://github.com/CVEO/dsh-digital-earth)', Accept: 'application/json' } })
  if (!response.ok) throw new Error('osm')
  const data = await response.json()
  if (data.remark || !Array.isArray(data.elements)) throw new Error('osm')
  const seen = new Set()
  return { limited: data.elements.length >= 90, rows: data.elements.slice(0, 190).flatMap(item => {
    const { tags, type, id } = item
    const { lon, lat } = item.center ?? item
    if (!tags || !['node', 'way', 'relation'].includes(type) || !Number.isSafeInteger(id) || id < 1 || !validPoint([lon, lat])) return []
    const objectId = `osm:${type}:${id}`
    if (seen.has(objectId)) return []
    seen.add(objectId)
    const farm = tags.aquaculture || /^(aquaculture|fishfarm)$/u.test(tags.landuse ?? '') || tags.water === 'fishpond'
    const industrial = tags.landuse === 'industrial' || /^(industrial|warehouse)$/u.test(tags.building ?? '') || tags.man_made === 'works'
    const group = tags.bridge === 'yes' && tags.highway ? 'transport' : farm ? 'farm' : tags.man_made === 'outfall' ? 'outfall'
      : tags.man_made === 'wastewater_plant' || tags.landuse === 'landfill' ? 'waste'
      : tags.waterway || tags.man_made === 'pumping_station' ? 'water' : industrial ? 'industrial'
        : tags.office === 'company' ? 'company' : tags.place ? 'context' : 'built'
    const name = [tags[`name:${language === 'en' ? 'en' : 'zh'}`], tags.name].find(value => typeof value === 'string' && value.trim())
    const row = evidence({ id: objectId, name: name?.trim().slice(0, 160), lon, lat, source: 'osm',
      centerPoint: Boolean(item.center), sourceUrl: `https://www.openstreetmap.org/${type}/${id}` }, group, area)
    return row ? [row] : []
  }) }
}

async function amapPages(lookup, scope, { types, term = '', pages = 1 }, signal) {
  const requestScope = types ? { ...scope, types } : scope
  const results = []
  let checked = false
  let nextPage = 1
  try {
    while (nextPage && nextPage <= pages) {
      const request = () => lookup(term, requestScope, signal, nextPage)
      const response = await request().catch(error => {
        if (signal.aborted || error.code !== 'rate' && error.status !== 429) throw error
        return request()
      })
      checked = true
      results.push(...response.results)
      nextPage = response.nextPage
    }
    return { results, checked, incomplete: false, limited: Boolean(nextPage) }
  } catch {
    return { results, checked, incomplete: true, limited: false }
  }
}

async function amapPlaces(lookup, area, signal) {
  if (!lookup) return { status: 'unconfigured', rows: [] }
  const outcomes = await Promise.all(amapSearches.map(search => amapPages(lookup, area.scope, search, signal)))
  const status = outcomes.every(outcome => !outcome.incomplete) ? 'ok'
    : outcomes.some(outcome => outcome.checked) ? 'partial' : 'unavailable'
  const unique = new Map()
  for (const outcome of outcomes) {
    for (const row of outcome.results) {
      if (!validPoint([row.lon, row.lat])) continue
      const group = categories.find(([, matches]) => matches.test(`${row.name} ${row.typeLabel ?? ''}`.trim()))?.[0]
        ?? (row.typeLabel?.startsWith('地名地址信息') ? 'context' : 'built')
      const id = `amap:${row.poiId ?? `${canonical(row.name)}:${row.lon}:${row.lat}`}`
      if (unique.has(id)) continue
      const item = evidence({ id, name: row.name, detail: row.detail, lon: row.lon, lat: row.lat, source: 'amap' }, group, area)
      if (item) unique.set(id, item)
    }
  }
  return { status, rows: [...unique.values()], limited: outcomes.some(outcome => outcome.limited) }
}

export function createNearbyAnalysis(fetch, now) {
  const cache = new Map()
  return async (body, lookup, signal) => {
    const area = analysisScope(body)
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(14500)].filter(Boolean))
    const key = JSON.stringify([area.selector, body.language === 'en'])
    const cached = cache.get(key)
    const open = cached?.expires > now() ? cached.result : osmPlaces(fetch, area, deadline, body.language).then(data => {
      const result = { ...data, status: 'ok' }
      cache.set(key, { result, expires: now() + 300000 })
      if (cache.size > 32) cache.delete(cache.keys().next().value)
      return result
    }).catch(() => ({ status: 'unavailable', rows: [] }))
    const [amap, osm] = await Promise.all([amapPlaces(lookup, area, deadline), open])
    signal?.throwIfAborted()
    const rows = [...amap.rows, ...osm.rows].sort((a, b) => a.meters - b.meters)
    return { sources: { amap: { status: amap.status, count: amap.rows.length }, osm: { status: osm.status, count: osm.rows.length } },
      rows, limited: Boolean(amap.limited || osm.limited) }
  }
}
