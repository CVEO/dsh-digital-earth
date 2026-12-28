import { distanceKm } from './place-routing.js'
import { canonical } from './global-place-search.js'

const transportOverride = /(?:地上|地下)?停车场|公共停车场|充电站|公交站|收费站|服务区/u
const officeOverride = /项目部|指挥部|售楼部|售楼处|营销中心|办事处|物业服务中心/u
const categories = [
  ['outfall', /排污口|排放口|排水口|入河排口|雨水排口|污水排口|尾水排口/u],
  ['waste', /污水处理|废水处理|污泥|垃圾填埋|垃圾焚烧|垃圾处理|固废|危废|再生水厂|废物处理/u],
  ['farm', /养殖场|养殖基地|水产养殖|渔场|鱼塘|虾塘|养鱼|养虾|养殖合作社|养猪场|养鸡场|屠宰/u],
  ['water', /水闸|泵站|水坝|堰坝|涵闸|水利|灌渠|排水渠|自来水厂|取水口|水文站|水质监测/u],
  ['industrial', /工厂|加工厂|制造|化工|化学|冶炼|冶金|电镀|表面处理|涂装|工业|仓储|工矿|产业园|纺织|印染|染整|制药|医药|生物科技|新材料|合成材料|复合材料|聚合材料|造纸|制革|生态革|皮革|金属|钒|锂电|新能源材料|石化|加油站|食品加工|建材|矿业/u],
  ['transport', /桥梁|公路桥|人行桥|大桥|渡口|码头|港口|公交站|停车场|充电站|收费站|服务区|桥$/u],
  ['company', /公司企业|有限公司|集团公司/u],
  ['context', /村庄|自然村|村民小组|行政村|街道办事处|住宅区|村$/u],
]
const amapTopologyNoise = /交叉口|路口名/u
const amapSearches = [
  { types: '170300', pages: 2 }, { term: '污水处理厂' }, { term: '排污口' },
  { term: '养殖场' }, { types: '170200', pages: 2 }, { types: '190000|150000|120000|140000' },
]
const industrySubLabels = [
  [/新能源材料|锂电|电池/u, '新能源材料', 'New energy'],
  [/复合材料/u, '复合材料', 'Composites'],
  [/聚合材料/u, '聚合材料', 'Polymers'],
  [/新材料|合成材料/u, '新材料', 'New materials'],
  [/化工|化学|石化/u, '化工', 'Chemical'],
  [/印染|染整/u, '印染', 'Dyeing'],
  [/纺织/u, '纺织', 'Textile'],
  [/制药|医药/u, '医药', 'Pharma'],
  [/生物科技|生物/u, '生物科技', 'Biotech'],
  [/冶炼|冶金|钒/u, '冶炼/金属', 'Metallurgy'],
  [/金属/u, '金属制品', 'Metal'],
  [/电镀|表面处理|涂装/u, '表面处理', 'Surface finish'],
  [/制革|生态革|皮革/u, '皮革/材料', 'Leather'],
  [/造纸/u, '造纸', 'Paper'],
  [/食品加工|屠宰/u, '食品加工', 'Food'],
  [/加油站/u, '加油站', 'Fuel station'],
  [/建材|矿业/u, '建材/矿业', 'Materials'],
  [/产业园|工业园/u, '工业园区', 'Industrial park'],
  [/仓储/u, '仓储', 'Warehouse'],
  [/工厂|加工厂|制造/u, '制造工厂', 'Manufacturing'],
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

const OSM_DETAIL_KEYS = [
  'operator', 'brand', 'website', 'contact:website', 'phone', 'contact:phone',
  'addr:full', 'addr:street', 'industrial', 'man_made', 'waterway', 'landuse',
  'building', 'office', 'amenity', 'description', 'note', 'wikidata',
]

function pickOsmTags(tags) {
  const out = {}
  let count = 0
  for (const key of OSM_DETAIL_KEYS) {
    const val = tags?.[key]
    if (typeof val !== 'string') continue
    const clean = val.trim().slice(0, 160)
    if (!clean) continue
    out[key] = clean
    if (++count >= 10) break
  }
  return count ? out : null
}

function osmSubType(tags, en) {
  const pick = (zh, label) => (en ? label : zh)
  if (tags.man_made === 'outfall') return pick('排污口', 'Outfall')
  if (tags.man_made === 'wastewater_plant') return pick('污水处理设施', 'Wastewater plant')
  if (tags.landuse === 'landfill') return pick('垃圾填埋场', 'Landfill')
  if (tags.aquaculture || /^(aquaculture|fishfarm)$/u.test(tags.landuse ?? '') || tags.water === 'fishpond') return pick('水产养殖/鱼塘', 'Aquaculture / pond')
  if (tags.man_made === 'pumping_station') return pick('泵站', 'Pumping station')
  if (tags.waterway === 'dam' || tags.waterway === 'weir') return pick('水坝/堰坝', 'Dam / weir')
  if (tags.waterway === 'sluice_gate') return pick('水闸', 'Sluice gate')
  if (tags.waterway === 'drain' || tags.waterway === 'canal') return pick('排水沟渠', 'Drain / canal')
  if (tags.waterway) return pick('河道', 'Waterway')
  if (tags.man_made === 'works') return pick('工厂/作坊', 'Industrial works')
  if (tags.building === 'warehouse') return pick('仓储建筑', 'Warehouse')
  if (tags.landuse === 'industrial' || tags.building === 'industrial') return pick('工业用地/厂房', 'Industrial site')
  if (tags.bridge === 'yes' && tags.highway) return pick('桥梁', 'Bridge')
  if (tags.office === 'company') return pick('企业办公', 'Company office')
  if (tags.amenity === 'hospital' || tags.amenity === 'clinic') return pick('医疗机构', 'Clinic / hospital')
  if (tags.amenity === 'school') return pick('学校', 'School')
  if (tags.place) return pick('村落/居民点', 'Settlement')
  return pick('建筑', 'Building')
}

function amapCategoryLabel(typeLabel, name, group, en) {
  let raw
  if (typeof typeLabel === 'string' && typeLabel.trim()) {
    const parts = typeLabel.split(';').map(part => part.trim()).filter(Boolean)
    const generic = new Set(['公司企业', '公司', '地名地址信息', '交通设施服务', '生活服务', '商务住宅'])
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      if (!generic.has(parts[i])) { raw = parts[i].slice(0, 40); break }
    }
    if (!raw) raw = parts.at(-1)?.slice(0, 40)
  }
  if (group === 'industrial' && (!raw || /^(?:公司|公司企业|企业)$/u.test(raw))) {
    const hit = industrySubLabels.find(([re]) => re.test(name ?? ''))
    if (hit) return en ? hit[2] : hit[1]
  }
  return raw
}

async function osmPlaces(fetch, area, signal, language) {
  const { lon, lat } = area.center
  const en = language === 'en'
  const asianExtract = lon >= 73 && lon <= 135 && lat >= 18 && lat <= 54
  const url = new URL(asianExtract ? 'https://ovp.dresel.systems/api-as/interpreter' : 'https://overpass.private.coffee/api/interpreter')
  const selectors = filters => filters.map(filter => `nwr${filter}(${area.selector});`).join('')
  url.searchParams.set('data', `[out:json][timeout:7][maxsize:16777216];(${selectors(osmFacilities)});out body center qt 90;(${selectors(osmContext)});out body center qt 100;`)
  const response = await fetch(url, { redirect: 'error', signal,
    headers: { 'User-Agent': 'DSH-Digital-Earth/2.1.2 (+https://github.com/CVEO/dsh-digital-earth)', Accept: 'application/json' } })
  if (!response.ok) throw new Error('osm')
  const data = await response.json()
  if (data.remark || !Array.isArray(data.elements)) throw new Error('osm')
  const seen = new Set()
  let facilityHits = 0
  let contextHits = 0
  const rows = data.elements.slice(0, 190).flatMap(item => {
    const { tags, type, id } = item
    const { lon, lat } = item.center ?? item
    if (!tags || !['node', 'way', 'relation'].includes(type) || !Number.isSafeInteger(id) || id < 1 || !validPoint([lon, lat])) return []
    const objectId = `osm:${type}:${id}`
    if (seen.has(objectId)) return []
    seen.add(objectId)
    const farm = tags.aquaculture || /^(aquaculture|fishfarm)$/u.test(tags.landuse ?? '') || tags.water === 'fishpond'
    const industrial = tags.landuse === 'industrial' || /^(industrial|warehouse)$/u.test(tags.building ?? '') || tags.man_made === 'works'
    const isFacility = Boolean(farm || industrial || tags.office === 'company' ||
      /^(wastewater_plant|outfall|pumping_station)$/u.test(tags.man_made ?? '') ||
      tags.landuse === 'landfill' || /^(dam|weir|sluice_gate)$/u.test(tags.waterway ?? ''))
    if (isFacility) facilityHits += 1
    else contextHits += 1
    const group = tags.bridge === 'yes' && tags.highway ? 'transport' : farm ? 'farm' : tags.man_made === 'outfall' ? 'outfall'
      : tags.man_made === 'wastewater_plant' || tags.landuse === 'landfill' ? 'waste'
      : tags.waterway || tags.man_made === 'pumping_station' ? 'water' : industrial ? 'industrial'
        : tags.office === 'company' ? 'company' : tags.place ? 'context' : 'built'
    const name = [tags[`name:${en ? 'en' : 'zh'}`], tags.name].find(value => typeof value === 'string' && value.trim())
    const subType = osmSubType(tags, en)
    const osmTags = pickOsmTags(tags)
    const row = evidence({ id: objectId, name: name?.trim().slice(0, 160), category: subType,
      ...(osmTags && { osmTags }), lon, lat, source: 'osm',
      centerPoint: Boolean(item.center), sourceUrl: `https://www.openstreetmap.org/${type}/${id}` }, group, area)
    return row ? [row] : []
  })
  return { limited: facilityHits >= 90 || contextHits >= 100, rows }
}

async function amapPages(lookup, scope, { types, term = '', pages = 1 }, signal, onBatch) {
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
      if (response.results.length) onBatch?.(response.results)
      nextPage = response.nextPage
    }
    return { results, checked, incomplete: false, limited: Boolean(nextPage) }
  } catch {
    return { results, checked, incomplete: true, limited: false }
  }
}

function collectAmapRows(unique, batch, area, en) {
  let added = 0
  for (const row of batch) {
    if (!validPoint([row.lon, row.lat])) continue
    const haystack = `${row.name} ${row.typeLabel ?? ''}`.trim()
    const matched = transportOverride.test(haystack) ? 'transport'
      : officeOverride.test(row.name ?? '') ? 'company'
      : categories.find(([, matches]) => matches.test(haystack))?.[0]
    if (!['outfall', 'waste', 'farm', 'water', 'industrial'].includes(matched) && amapTopologyNoise.test(haystack)) continue
    const group = matched ?? (row.typeLabel?.startsWith('地名地址信息') ? 'context' : 'built')
    const id = `amap:${row.poiId ?? `${canonical(row.name)}:${row.lon}:${row.lat}`}`
    if (unique.has(id)) continue
    const category = amapCategoryLabel(row.typeLabel, row.name, group, en)
    const item = evidence({ id, name: row.name, detail: row.detail,
      ...(row.poiId && { poiId: row.poiId, sourceUrl: `https://ditu.amap.com/place/${row.poiId}` }),
      ...(row.typeLabel && { typeLabel: row.typeLabel }),
      ...(category && { category }), lon: row.lon, lat: row.lat, source: 'amap' }, group, area)
    if (item) { unique.set(id, item); added += 1 }
  }
  return added
}

async function amapPlaces(lookup, area, signal, en, onProgress) {
  if (!lookup) return { status: 'unconfigured', rows: [] }
  const unique = new Map()
  const outcomes = await Promise.all(amapSearches.map(search => amapPages(lookup, area.scope, search, signal, batch => {
    if (collectAmapRows(unique, batch, area, en) > 0) onProgress?.([...unique.values()])
  })))
  const status = outcomes.every(outcome => !outcome.incomplete) ? 'ok'
    : outcomes.some(outcome => outcome.checked) ? 'partial' : 'unavailable'
  return { status, rows: [...unique.values()], limited: outcomes.some(outcome => outcome.limited) }
}

function dedupeOsmTransport(osmRows) {
  const sorted = [...osmRows].sort((a, b) => a.meters - b.meters)
  const keptBridges = []
  const out = []
  for (const row of sorted) {
    if (row.group === 'transport' && row.name) {
      const key = canonical(row.name)
      if (keptBridges.some(prev => prev.key === key && distanceKm(prev.row, row) <= 1.2)) continue
      keptBridges.push({ key, row })
    }
    out.push(row)
  }
  return out
}

function mergeNearbyRows(amapRows, osmRows) {
  const merged = amapRows.map(row => ({ ...row }))
  const remainingOsm = []
  for (const osm of dedupeOsmTransport(osmRows)) {
    const osmKey = osm.name ? canonical(osm.name) : ''
    const maxKm = ['waste', 'industrial'].includes(osm.group) ? 0.15 : 0.05
    const match = merged.find(item => item.group === osm.group &&
      distanceKm(item, osm) <= maxKm && (!osmKey || canonical(item.name) === osmKey))
    if (match) {
      if (osm.sourceUrl) match.osmUrl = osm.sourceUrl
      if (!match.sourceUrl && osm.sourceUrl) match.sourceUrl = osm.sourceUrl
      if (osm.osmTags && !match.osmTags) match.osmTags = osm.osmTags
      match.mergedSources = ['amap', 'osm']
    } else {
      remainingOsm.push(osm)
    }
  }
  return [...merged, ...remainingOsm].sort((a, b) => a.meters - b.meters)
}

export function createNearbyAnalysis(fetch, now) {
  const osmCache = new Map()
  const fullCache = new Map()
  const inFlight = new Map()
  return async (body, lookup, signal, onPartial) => {
    const area = analysisScope(body)
    const en = body.language === 'en'
    const key = JSON.stringify([area.selector, en])
    const fullKey = JSON.stringify([key, Boolean(lookup), body.provider ?? ''])
    const fullHit = fullCache.get(fullKey)
    if (fullHit?.expires > now()) return fullHit.result

    const existing = inFlight.get(fullKey)
    if (existing) {
      if (onPartial) {
        if (existing.latest) onPartial(existing.latest)
        existing.listeners.add(onPartial)
      }
      try {
        const result = await existing.promise
        signal?.throwIfAborted()
        return result
      } finally {
        if (onPartial) existing.listeners.delete(onPartial)
      }
    }

    const listeners = new Set(onPartial ? [onPartial] : [])
    const entry = { listeners, latest: null, promise: null }
    const deadline = AbortSignal.timeout(14500)
    let partialAmap = []
    let partialOsm = []
    let lastCount = 0
    const emit = () => {
      const rows = mergeNearbyRows(partialAmap, partialOsm)
      if (!rows.length || rows.length === lastCount) return
      lastCount = rows.length
      const snapshot = {
        sources: {
          amap: { status: lookup ? 'ok' : 'unconfigured', count: partialAmap.length },
          osm: { status: 'ok', count: partialOsm.length },
        },
        ...(lookup?.providerId && { amapProvider: lookup.providerId }),
        rows, limited: false,
      }
      entry.latest = snapshot
      for (const fn of listeners) fn(snapshot)
    }

    const cached = osmCache.get(key)
    const open = cached?.expires > now() ? Promise.resolve(cached.result).then(res => {
      partialOsm = res.rows; emit(); return res
    }) : osmPlaces(fetch, area, deadline, body.language).then(data => {
      const result = { ...data, status: 'ok' }
      osmCache.set(key, { result, expires: now() + 300000 })
      if (osmCache.size > 32) osmCache.delete(osmCache.keys().next().value)
      partialOsm = result.rows
      emit()
      return result
    }).catch(() => ({ status: 'unavailable', rows: [] }))

    entry.promise = Promise.all([
      amapPlaces(lookup, area, deadline, en, rows => { partialAmap = rows; emit() }),
      open,
    ]).then(([amap, osm]) => {
      const rows = mergeNearbyRows(amap.rows, osm.rows)
      const result = {
        sources: { amap: { status: amap.status, count: amap.rows.length }, osm: { status: osm.status, count: osm.rows.length } },
        ...(lookup?.providerId && { amapProvider: lookup.providerId }),
        rows, limited: Boolean(amap.limited || osm.limited),
      }
      if (['ok', 'unconfigured'].includes(amap.status) && osm.status === 'ok') {
        fullCache.set(fullKey, { result, expires: now() + 180000 })
        if (fullCache.size > 24) fullCache.delete(fullCache.keys().next().value)
      }
      return result
    }).finally(() => { inFlight.delete(fullKey) })

    inFlight.set(fullKey, entry)
    try {
      const result = await entry.promise
      signal?.throwIfAborted()
      return result
    } finally {
      if (onPartial) listeners.delete(onPartial)
    }
  }
}
