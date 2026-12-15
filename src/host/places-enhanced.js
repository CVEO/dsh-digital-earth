import { buildingName, knownBuilding, matchesBuildingAbbreviation, matchesKnownBuilding } from './place-aliases.js'
import { canonical, globalPlaceIntent } from './global-place-search.js'
import { findLandmarks } from './landmark-catalog.js'
import { isPlaceFragment } from '../shared/place-text.js'

const transport = /公交站|公交车站|巴士站|地铁站|停车场|bus stop|car park/iu
const smallBusiness = /餐饮服务|住宿服务|购物服务|商务住宅|便利店|hotel|restaurant|shop/iu
const localSuffix = /[区县村乡镇]$|教学楼|实验楼|校区/u
const completePlace = /(?:博物馆|美术馆|女神像|雕像|教堂|大厦|公园|机场|大学|[宫塔楼桥寺])$/u
const fold = text => canonical(text ?? '')

function similarity(a, b) {
  if (a.length < 2 || b.length < 2) return 0
  const grams = text => new Set(Array.from(text.slice(1), (_, i) => text.slice(i, i + 2)))
  const left = grams(a), right = grams(b)
  return 2 * [...left].filter(gram => right.has(gram)).length / (left.size + right.size)
}

function oneEdit(a, b) {
  if (a.length > b.length) return oneEdit(b, a)
  if (a.length < 3 || b.length - a.length > 1) return false
  let i = 0, j = 0, changes = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++changes > 1) return false
    if (a.length === b.length) i++
    j++
  }
  return changes + b.length - j <= 1
}

export function placeInfo(row, source) {
  const box = row.bbox
  const bounds = box && [box.west, box.south, box.east, box.north]
  const coordinates = [row.lon, row.lat].every(Number.isFinite) ? [row.lon, row.lat] : null
  return { ...row, source, place_name: row.name, coordinate_system: coordinates || bounds ? 'WGS84' : null,
    coordinates, bounds: bounds || (coordinates && [...coordinates, ...coordinates]), bbox_kind: bounds ? 'provider_extent' : coordinates ? 'point_extent' : null }
}

function campusSpelling(query) {
  const expanded = query.replace(/^武大(?=信部|信息)/u, '武汉大学').replace(/^武汉大学信部/u, '武汉大学信息学部')
  if (!/大学|学院|学部|校区/u.test(expanded)) return query
  return expanded.replace(/第?([一二三四五六七八九1-9])(?:号)?(?:教学大楼|教学楼|教|叫)$/u, (_, n) =>
    `${Number(n) || '零一二三四五六七八九'.indexOf(n)}号教学楼`)
}

function plan(query, global) {
  const known = knownBuilding(query)
  const building = buildingName(query)
  const term = global?.term ?? query
  const expanded = campusSpelling(query)
  const stem = building?.qualifiedStem ?? query.replace(/^(?:[\p{Script=Han}]{2,6}?[省市区县]){1,3}(?=.{2,}$)/u, '')
  const variants = [...new Set([query, known?.query, expanded, term, stem].filter(Boolean))]
  return { global, known, building, term: fold(term), full: fold(query), variants, expanded: fold(expanded), raw: query }
}

const largePlace = /[湖山](?:\s|$)|大学|学院|宫殿|故宫|景区|borough|mountain|volcano|lake|university|palace|park/iu
const adminName = value => fold(value).replace(/(?:city|市)$/u, '')
const shortQuery = value => value.length <= (/\p{Script=Han}/u.test(value) ? 4 : 8)
const geographyName = (value, city) => {
  const stem = fold(value).replace(/(?:风景名胜区|风景区|景区|旅游区)$/u, '')
  const locality = adminName(city)
  return locality && stem.startsWith(locality) && stem.length >= locality.length + 2 ? stem.slice(locality.length) : stem
}

function score(row, intent, primary) {
  const name = fold(row.name)
  const { global, full, term, known, building, expanded, raw } = intent
  const expectedCountry = global?.country?.code
  const city = global?.city
  const admin = [row.city, ...row.regionNames ?? []].map(adminName).filter(Boolean)
  const inCity = city && [city.city, city.name, ...city.names ?? []].some(value => admin.includes(adminName(value)))
  if (expectedCountry && (row.countryCode ? row.countryCode !== expectedCountry : !inCity)) return null
  if (city && !inCity && (admin.length || name !== full)) return null
  const local = matchesKnownBuilding(known, row)
  const named = name === full || name === term
  const geographicMatch = row.source?.id === primary && largePlace.test(`${row.typeLabel ?? ''} ${row.name}`) &&
    [full, term].some(value => geographyName(row.name, row.city) === geographyName(value, row.city))
  const aliases = row.aliases ?? []
  const matchingAlias = aliases.find(text => fold(text) === term || fold(text) === full)
  const alias = matchingAlias || geographicMatch || (expanded !== full && name === expanded) || matchesBuildingAbbreviation(building, row)
  const fragmentAlias = aliases.find(text => isPlaceFragment(term, fold(text)))
  const fragment = isPlaceFragment(term, name) || fragmentAlias
  const short = name.length >= 2 && term.length >= 2 && (name.startsWith(term) || term.startsWith(name))
  const fuzzy = Math.max(similarity(term, name), similarity(full, name))
  let match = local ? 'alias' : named ? 'exact' : alias ? 'alias' : fragment ? 'fragment'
    : short || oneEdit(term, name) || fuzzy >= 0.32 ? 'possible' : null
  if (row.region) return { row, score: -20 }
  if (!match) return null
  const category = `${row.typeLabel ?? ''} ${row.name}`
  const nearbyFacility = transport.test(category) && !transport.test(raw)
  const business = smallBusiness.test(category) && !smallBusiness.test(raw)
  const weight = local ? 135 : named ? 110 : alias ? 104 : fragment ? 75 : 45 + 25 * fuzzy
  const prominentFragment = match === 'fragment' && shortQuery(term)
  const popularity = Math.min(prominentFragment ? 55 : 24, Math.log2(1 + (row.prominence ?? 0)) * (prominentFragment ? 8 : 4))
  const hasAddress = Boolean(row.regionLabel || admin.length)
  const addressedPrimary = shortQuery(term) && !largePlace.test(category) ? 8 : 16
  const sourceWeight = row.source?.id === primary && hasAddress ? addressedPrimary : row.wikidata_id && !hasAddress ? -16 : 0
  const administrativeMismatch = !named && /[湖山塔河路桥]$/u.test(term) && /[区市县镇]$/u.test(name)
  if (nearbyFacility) match = 'possible'
  const related = local ? [{ name: '武汉大学信息学部', query: '武汉大学信息学部', relation: 'campus' }]
    : row.related?.length ? row.related : row.city && fold(row.city) !== name ? [{ name: row.city, query: row.city, relation: 'city' }] : []
  const matchText = matchingAlias || fragmentAlias
  const matchTerm = global?.term !== raw ? global?.term : undefined
  return { row: { ...row, match_kind: match, match_text: matchText, match_term: matchTerm, related }, score: weight + popularity + sourceWeight +
    (inCity || global?.country ? 18 : 0) - (administrativeMismatch ? 12 : 0) - (nearbyFacility ? 58 : business && !local ? 22 : 0) }
}

function pointInBox(point, box) {
  return box && point.lon >= box.west && point.lon <= box.east && point.lat >= box.south && point.lat <= box.north
}

function samePlace(row, other) {
  if (row.region) return row.region === other.region
  if (row.wikidata_id && row.wikidata_id === other.wikidata_id) return true
  if (row.countryCode && other.countryCode && row.countryCode !== other.countryCode) return false
  const sameGeography = largePlace.test([row.name, other.name, row.typeLabel, other.typeLabel].join(' ')) &&
    geographyName(row.name, row.city || other.city) === geographyName(other.name, other.city || row.city)
  const names = place => [place.name, ...place.aliases ?? []].map(fold)
  const aliases = names(other)
  if (!sameGeography && !names(row).some(name => name && aliases.includes(name))) return false
  if (row.bbox && pointInBox(other, row.bbox) || other.bbox && pointInBox(row, other.bbox)) return true
  if (![row.lon, row.lat, other.lon, other.lat].every(Number.isFinite)) return false
  const sameRegion = [row.city, ...row.regionNames ?? []].map(adminName).filter(Boolean)
    .some(region => [other.city, ...other.regionNames ?? []].map(adminName).includes(region))
  const radius = sameGeography ? (sameRegion ? 4 : 3.2) : 0.11
  const dLon = (row.lon - other.lon) * Math.cos((row.lat + other.lat) * Math.PI / 360)
  return 111 * Math.hypot(dLon, row.lat - other.lat) < radius
}

function combine(records, intent, primary) {
  const candidates = records.map(row => score(row, intent, primary)).filter(Boolean).sort((a, b) => b.score - a.score)
  const results = []
  for (const { row } of candidates) {
    const index = results.findIndex(other => samePlace(row, other))
    if (index < 0) results.push(row)
    else if (!results[index].bbox && row.bbox) {
      results[index] = { ...results[index], bbox: row.bbox, bounds: row.bounds, bbox_kind: row.bbox_kind }
    }
  }
  return results
}

export async function enhancedPlaces(body, { primary, alternate, lookup, globalLookup, signal }) {
  const query = body.query.trim().normalize('NFKC')
  const intent = plan(query, globalLookup && globalPlaceIntent(query))
  const suggesting = body.suggest === true
  const deadline = AbortSignal.timeout(suggesting ? 4800 : 12500)
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline
  const qualified = intent.global?.country || intent.global?.city
  const addGlobal = intent.global && !intent.known && !intent.building && intent.full === intent.expanded &&
    (!localSuffix.test(intent.raw) || qualified)
  const landmarks = intent.global ? findLandmarks(intent.global, body.language === 'en' ? 'en' : 'zh') : []
  const wiki = row => placeInfo(row, { id: 'wikidata', type: 'wikidata' })
  const landmarkTimeout = AbortSignal.any([bounded, AbortSignal.timeout(suggesting ? 1600 : 4200)])
  const globalTimeout = landmarks.length ? landmarkTimeout : suggesting ? bounded : AbortSignal.any([bounded, AbortSignal.timeout(8500)])
  const nativeTimeout = landmarks.length ? landmarkTimeout : bounded
  const nativePromise = Promise.resolve().then(() => lookup({ ...body, query: intent.known?.query ?? body.query, provider: primary }, nativeTimeout))
  const globalPromise = addGlobal ? Promise.resolve().then(() => globalLookup(intent.global, globalTimeout)) : Promise.resolve([])
  const first = await nativePromise.then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }))
  const native = first.status === 'fulfilled' ? first.value : null
  const primaryStrong = !suggesting && !qualified && !landmarks.length && native?.results?.length &&
    combine(native.results, intent, primary).some(row => ['exact', 'alias'].includes(row.match_kind) && (row.regionLabel || row.city))
  const global = primaryStrong
    ? await new Promise(resolve => {
        const done = result => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(result) }
        const onAbort = () => done({ status: 'fulfilled', value: [] })
        const timer = setTimeout(() => done({ status: 'fulfilled', value: [] }), 2600)
        signal?.addEventListener('abort', onAbort, { once: true })
        globalPromise.then(value => done({ status: 'fulfilled', value }), reason => done({ status: 'rejected', reason }))
      })
    : await globalPromise.then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }))
  signal?.throwIfAborted()
  const online = global.status === 'fulfilled' ? global.value : []
  const mapped = [...landmarks, ...online.filter(row => !landmarks.some(landmark => landmark.wikidata_id === row.wikidata_id))]
    .map(wiki)
  let records = [...native?.results ?? [], ...mapped]
  let rows = combine(records, intent, primary)
  if (suggesting) return { results: rows.filter(row => (row.coordinates || row.poiId || row.region) &&
      (!completePlace.test(intent.raw) || row.match_kind !== 'possible')).slice(0, body.pageSize) }
  const effective = () => rows[0] && ['exact', 'alias'].includes(rows[0].match_kind) &&
    (!intent.known || matchesKnownBuilding(intent.known, rows[0]))
  if (!effective() && !bounded.aborted) {
    const variant = intent.variants[1]
    const spelling = variant ? { query: variant } : native?.type === 'amap' ? { scope: { mode: 'tips' } } : null
    const alternateQuery = qualified ? intent.global.term : variant ?? body.query
    const requests = [
      spelling && native && native.type !== 'nominatim' && !qualified && { ...body, ...spelling, provider: primary },
      alternate && { ...body, query: alternateQuery, provider: alternate },
    ].filter(Boolean)
    const alternatives = await Promise.allSettled(requests.map(request => lookup(request, bounded)))
    records = records.concat(alternatives.flatMap(result => result.status === 'fulfilled' ? result.value.results : []))
    rows = combine(records, intent, primary)
  }
  signal?.throwIfAborted()
  if (!rows.length && !native && first.status === 'rejected') throw first.reason
  const size = native?.pageSize ?? body.pageSize ?? 8
  const paging = native && !qualified ? { ...native, total: rows.every(row => row.source.id === native.provider) ? native.total : null }
    : { page: 1, pageSize: size, total: null, hasMore: false, nextPage: null, pagination: 'limited' }
  const fallback = !native && rows[0]?.source.id !== primary ? rows[0]?.source : undefined
  const mixed = rows.some(row => row.source.id !== primary)
  const candidates = body.candidatePool && (mixed || !paging.hasMore) ? rows : undefined
  return { ...paging, provider: native?.provider ?? primary, type: native?.type ?? rows[0]?.source.type, results: rows.slice(0, size),
    ...(candidates && { candidates }),
    ...(fallback && { fallback, fallbackReason: first.status === 'rejected' ? first.reason.code : undefined }) }
}
