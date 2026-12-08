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

function plan(query) {
  const global = globalPlaceIntent(query)
  const known = knownBuilding(query)
  const building = buildingName(query)
  const term = global?.term ?? query
  const expanded = campusSpelling(query)
  const stem = building?.qualifiedStem ?? query.replace(/^(?:[\p{Script=Han}]{2,6}?[省市区县]){1,3}(?=.{2,}$)/u, '')
  const variants = [...new Set([query, known?.query, expanded, term, stem].filter(Boolean))]
  return { global, known, building, term: fold(term), full: fold(query), variants, expanded: fold(expanded), raw: query }
}

function score(row, intent) {
  const name = fold(row.name)
  const { global, full, term, known, building, expanded, raw } = intent
  const expectedCountry = global?.country?.code ?? global?.city?.code
  const inContext = row.wikidata_id || (global?.city && [row.city, row.detail].some(value => fold(value).includes(fold(global.city.name))))
  if (expectedCountry && (row.countryCode && row.countryCode !== expectedCountry || !inContext && row.countryCode !== expectedCountry)) return null
  const local = matchesKnownBuilding(known, row)
  const named = name === full || name === term && (!expectedCountry || inContext || row.countryCode === expectedCountry)
  const aliases = row.aliases ?? []
  const matchingAlias = aliases.find(text => fold(text) === term || fold(text) === full)
  const alias = matchingAlias || (expanded !== full && name === expanded) || matchesBuildingAbbreviation(building, row)
  const fragmentAlias = aliases.find(text => isPlaceFragment(term, fold(text)))
  const fragment = isPlaceFragment(term, name) || fragmentAlias
  const short = name.length >= 2 && term.length >= 2 && (name.startsWith(term) || term.startsWith(name))
  const fuzzy = Math.max(similarity(term, name), similarity(full, name))
  let match = local ? 'alias' : named ? 'exact' : alias ? 'alias' : fragment ? 'fragment'
    : short || oneEdit(term, name) || fuzzy >= 0.32 ? 'possible' : null
  if (row.region) return { row, score: -20 }
  if (!match || match === 'fragment' && global?.city && !inContext) return null
  const category = `${row.typeLabel ?? ''} ${row.name}`
  const nearbyFacility = transport.test(category) && !transport.test(raw)
  const business = smallBusiness.test(category) && !smallBusiness.test(raw)
  const weight = local ? 135 : named ? 110 : alias ? 104 : fragment ? 71 : 45 + 25 * fuzzy
  const popularity = Math.min(match === 'fragment' ? 24 : 36, Math.log2(1 + (row.prominence ?? 0)) * (match === 'fragment' ? 3 : 5))
  if (nearbyFacility) match = 'possible'
  const related = local ? [{ name: '武汉大学信息学部', query: '武汉大学信息学部', relation: 'campus' }]
    : row.related?.length ? row.related : row.city && fold(row.city) !== name ? [{ name: row.city, query: row.city, relation: 'city' }] : []
  const matchText = matchingAlias || fragmentAlias
  const matchTerm = global?.term !== raw ? global?.term : undefined
  return { row: { ...row, match_kind: match, match_text: matchText, match_term: matchTerm, related }, score: weight + popularity + (row.catalog ? 14 : 0) +
    (inContext && expectedCountry ? 18 : 0) - (nearbyFacility ? 58 : business && !local ? 22 : 0) }
}

function samePlace(row, other) {
  if (row.region) return row.region === other.region
  if (row.wikidata_id && row.wikidata_id === other.wikidata_id) return true
  const sameName = fold(row.name) === fold(other.name)
  const margin = sameName && (row.catalog || other.catalog) ? 0.001 : 0.0006
  return Number.isFinite(row.lon) && Number.isFinite(other.lon) && Math.abs(row.lon - other.lon) < margin && Math.abs(row.lat - other.lat) < margin &&
    (sameName || [other.name, ...other.aliases ?? []].some(name => [row.name, ...row.aliases ?? []].some(alias => fold(alias) === fold(name))))
}

function combine(records, intent) {
  const candidates = records.map(row => score(row, intent)).filter(Boolean).sort((a, b) => b.score - a.score)
  const results = []
  for (const { row } of candidates) {
    if (!results.some(other => samePlace(row, other))) results.push(row)
  }
  return results
}

export async function enhancedPlaces(body, { primary, alternate, lookup, globalLookup, signal }) {
  const intent = plan(body.query.trim().normalize('NFKC'))
  const suggesting = body.suggest === true
  const deadline = AbortSignal.timeout(suggesting ? 4800 : 12500)
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline
  const qualified = intent.global?.country || intent.global?.city
  const addGlobal = intent.global && !intent.known && !intent.building && intent.full === intent.expanded &&
    (!localSuffix.test(intent.raw) || qualified)
  const landmarks = findLandmarks(intent.global, body.language === 'en' ? 'en' : 'zh')
  const knownPoint = intent.known?.mapPoint
  const wiki = row => placeInfo(row, { id: 'wikidata', type: 'wikidata' })
  const campus = knownPoint && placeInfo({ name: intent.known.names[0], detail: intent.known.detail, ...knownPoint }, { id: 'osm', type: 'osm', name: 'OpenStreetMap' })
  if (suggesting && (campus || landmarks.length && landmarks.every(row => row.match_kind !== 'fragment'))) {
    return { results: combine(campus ? [campus] : landmarks.map(wiki), intent).slice(0, body.pageSize) }
  }
  const landmarkTimeout = AbortSignal.any([bounded, AbortSignal.timeout(suggesting ? 1600 : 4200)])
  const globalTimeout = landmarks.length ? landmarkTimeout : suggesting ? bounded : AbortSignal.any([bounded, AbortSignal.timeout(8500)])
  const nativeTimeout = landmarks.length || knownPoint ? landmarkTimeout : bounded
  const [first, global] = await Promise.allSettled([
    lookup({ ...body, query: intent.known?.query ?? body.query, provider: primary }, nativeTimeout),
    addGlobal ? globalLookup(intent.global, globalTimeout) : [],
  ])
  signal?.throwIfAborted()
  const native = first.status === 'fulfilled' ? first.value : null
  const online = global.status === 'fulfilled' ? global.value : []
  const mapped = [...landmarks, ...online.filter(row => !landmarks.some(landmark => landmark.wikidata_id === row.wikidata_id))]
    .map(wiki)
  let records = [...native?.results ?? [], ...mapped]
  let rows = combine(records, intent)
  if (suggesting) return { results: rows.filter(row => (row.coordinates || row.poiId || row.region) &&
      (!completePlace.test(intent.raw) || row.match_kind !== 'possible')).slice(0, body.pageSize) }
  if (campus && !rows.some(row => matchesKnownBuilding(intent.known, row))) {
    records.push(campus)
    rows = combine(records, intent)
  }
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
    rows = combine(records, intent)
  }
  signal?.throwIfAborted()
  if (!rows.length && !native && first.status === 'rejected') throw first.reason
  const size = native?.pageSize ?? body.pageSize ?? 8
  const paging = native && !qualified ? { ...native, total: rows.every(row => row.source.id === native.provider) ? native.total : null }
    : { page: 1, pageSize: size, total: null, hasMore: false, nextPage: null, pagination: 'limited' }
  const fallback = !native && rows[0]?.source.id !== primary ? rows[0]?.source : undefined
  return { ...paging, provider: native?.provider ?? primary, type: native?.type ?? rows[0]?.source.type, results: rows.slice(0, size),
    ...(fallback && { fallback, fallbackReason: first.status === 'rejected' ? first.reason.code : undefined }) }
}
