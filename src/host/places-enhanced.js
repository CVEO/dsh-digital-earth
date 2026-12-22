import { buildingName, knownBuilding, matchesBuildingAbbreviation, matchesKnownBuilding } from './place-aliases.js'
import { canonical, globalPlaceIntent } from './global-place-search.js'
import { findLandmarks } from './landmark-catalog.js'
import { isEastLakeName, listedChildIntent, listedPlaceChildren, listedScenicChildren, listedWaterReference, matchesListedChild } from './place-children.js'
import { distanceKm, regionalEvidence, rewrittenName } from './place-routing.js'
import { fuzzyPlaceMatch, matchesPlaceLocality, providerPlaceRetries, samePlaceNumbers, splitPlaceLocality } from './place-fuzzy.js'
import { matchesPlaceType } from './place-semantic.js'
import { isPlaceFragment } from '../shared/place-text.js'

const transport = /公交站|公交车站|巴士站|地铁站|停车场|bus stop|car park/iu
const smallBusiness = /餐饮服务|住宿服务|购物服务|商务住宅|便利店|hotel|restaurant|shop/iu
const auxiliaryPlace = /(?:分馆|馆区|分校|校区|分院|院区|分部|分店|售票处|游客中心|观景台|展望台|观景层|入口|出口|停车场|[东西南北](?:门|院区))/u
const unfinishedPlace = /(?:建设中|规划中|筹建中|尚未开放)/u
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

function plan(query, near, sourceOnly) {
  const global = globalPlaceIntent(query)
  const known = knownBuilding(query)
  const building = buildingName(query)
  const { regions, name } = sourceOnly ? splitPlaceLocality(query) : { regions: [], name: query }
  const term = regions.length ? name : global?.term ?? name
  const expanded = campusSpelling(query)
  const stem = building?.qualifiedStem ?? query.replace(/^(?:[\p{Script=Han}]{2,6}?[省市区县]){1,3}(?=.{2,}$)/u, '')
  const child = listedChildIntent(query, near)
  const variants = [...new Set([query, known?.query, child?.query, expanded, term, stem].filter(Boolean))]
  return { global, known, building, child, near, regions, sourceOnly, term: fold(term), full: fold(query), variants, expanded: fold(expanded), raw: query }
}

const largePlace = /[湖山](?:\s|$)|大学|学院|宫殿|故宫|景区|borough|mountain|volcano|lake|university|palace|park/iu
const scenicSuffix = /(?:生态旅游风景区|风景名胜区|风景区|景区|旅游区)$/u
const adminName = value => fold(value).replace(/(?:city|市)$/u, '')
const shortQuery = value => value.length <= (/\p{Script=Han}/u.test(value) ? 4 : 8)
const geographyName = (value, city) => {
  const stem = fold(value).replace(scenicSuffix, '')
  const locality = adminName(city)
  return locality && stem.startsWith(locality) && stem.length >= locality.length + 2 ? stem.slice(locality.length) : stem
}

const scenicNameMatch = (row, term) => scenicSuffix.test(fold(row.name)) && geographyName(row.name, row.city).endsWith(term)

function score(row, intent, primary) {
  if (!matchesPlaceType(row, intent.targetType)) return null
  const name = fold(row.name)
  const { global, full, term, known, building, expanded, raw } = intent
  const inferredRegion = global?.city || global?.country ? null : intent.rewrite?.regionHint
  const expectedCountry = global?.country?.code ?? global?.city?.code
  const city = global?.city
  const admin = [row.city, ...row.regionNames ?? []].map(adminName).filter(Boolean)
  const inCity = city && [city.city, city.name, ...city.names ?? []].some(value => admin.includes(adminName(value)))
  // Amap's six-digit area code implies only its broad service region.
  if (expectedCountry && row.countryCode !== expectedCountry && (!inCity || row.countryCode && row.source?.type !== 'amap')) return null
  if (city && !inCity && (admin.length || name !== full)) return null
  const localMatch = !intent.regions.length || matchesPlaceLocality(row, intent.regions)
  if (!localMatch && !row.region && (name !== full || row.city || row.district || row.regionLabel)) return null
  const local = matchesKnownBuilding(known, row)
  const child = matchesListedChild(intent.child, row)
  const aiMatch = (row.matched_rewrite || rewrittenName(row, intent.rewrite)) && regionalEvidence(row, inferredRegion) > -38
  const named = name === full || name === term
  const core = intent.sourceOnly ? fold(row.name.replace(/\s*[（(][^()（）]*[)）]\s*$/u, '')) : name
  const buildingCore = intent.sourceOnly && /\p{Nd}/u.test(term) ? name.replace(/(?:大楼|大厦|tower|building)$/u, '') : name
  const coreMatch = core !== name && (core === term || core === full) || buildingCore !== name && buildingCore === term
  const geographicMatch = row.source?.id === primary && largePlace.test(`${row.typeLabel ?? ''} ${row.name}`) &&
    [full, term].some(value => geographyName(row.name, row.city) === geographyName(value, row.city))
  const aliases = row.aliases ?? []
  const matchingAlias = aliases.find(text => fold(text) === term || fold(text) === full)
  const alias = row.locality_match || child || matchingAlias || aiMatch || coreMatch || geographicMatch || scenicNameMatch(row, term) ||
    (expanded !== full && name === expanded) || matchesBuildingAbbreviation(building, row)
  const fragmentAlias = aliases.find(text => isPlaceFragment(term, fold(text)))
  const fragment = isPlaceFragment(term, name) || fragmentAlias
  const qualifiedFragment = intent.sourceOnly && intent.regions.length && fragment && localMatch
  const short = name.length >= 2 && term.length >= 2 && (name.startsWith(term) || term.startsWith(name))
  const typo = intent.sourceOnly ? Math.max(fuzzyPlaceMatch(term, name), ...aliases.map(alias => fuzzyPlaceMatch(term, alias))) : 0
  const fuzzy = Math.max(typo, similarity(term, name), intent.sourceOnly && (city || intent.regions.length) ? 0 : similarity(full, name))
  if (intent.sourceOnly && !named && !alias && /\p{Nd}/u.test(term) && !samePlaceNumbers(term, name)) return null
  let match = local ? 'alias' : named ? 'exact' : alias ? 'alias' : fragment ? 'fragment'
    : short || typo || oneEdit(term, name) || fuzzy >= 0.32 ? 'possible' : null
  if (row.region) return { row, score: -20 }
  if (!match) return null
  const category = `${row.typeLabel ?? ''} ${row.name}`
  const nearbyFacility = transport.test(category) && !transport.test(raw)
  const business = smallBusiness.test(category) && !smallBusiness.test(raw)
  const auxiliary = intent.sourceOnly && !named && auxiliaryPlace.test(name) && !auxiliaryPlace.test(raw)
  const unfinished = intent.sourceOnly && unfinishedPlace.test(name) && !unfinishedPlace.test(raw)
  const weight = local || child && !intent.child.ambiguous ? 135
    : row.locality_match === 'historical' ? 125 : row.locality_match === 'exact' ? 116
      : named ? 110 : child ? 106 : alias ? 104 : fragment ? 75 : 45 + 25 * fuzzy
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
  const proximity = intent.near && Number.isFinite(row.lon) && Number.isFinite(row.lat)
    ? Math.max(0, 32 * (1 - distanceKm(row, { lon: intent.near[0], lat: intent.near[1] }) / 8)) : 0
  const view = intent.viewport && Number.isFinite(row.lon) && Number.isFinite(row.lat)
    ? Math.max(0, 14 * (1 - distanceKm(row, intent.viewport) / intent.viewport.radius)) : 0
  return { row: { ...row, match_kind: match, match_text: matchText, match_term: matchTerm, related }, score: weight + popularity + sourceWeight + proximity + view +
    regionalEvidence(row, inferredRegion) +
    (inCity || global?.country ? 18 : 0) - (administrativeMismatch ? 12 : 0) - (nearbyFacility ? 58 : business && !local ? 22 : 0) -
    (qualifiedFragment ? 18 : 0) - (auxiliary ? 24 : 0) - (unfinished ? 28 : 0) }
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
  return distanceKm(row, other) < radius
}

function combine(records, intent, primary) {
  const candidates = records.filter(row => row.coordinates || row.poiId || row.region)
    .map(row => score(row, intent, primary)).filter(Boolean).sort((a, b) => b.score - a.score)
  const results = []
  for (const { row } of candidates) {
    const index = results.findIndex(other => samePlace(row, other))
    if (index < 0) results.push(row)
    else {
      const previous = results[index]
      const childIds = [...new Set([...(previous.childIds ?? []), ...(row.childIds ?? [])])]
      results[index] = { ...previous, ...(!previous.matched_rewrite && row.matched_rewrite && { matched_rewrite: row.matched_rewrite }),
        ...(childIds.length && { childIds }), ...(!previous.bbox && row.bbox &&
        { bbox: row.bbox, bounds: row.bounds, bbox_kind: row.bbox_kind }) }
    }
  }
  return results
}

function preserveExactPreview(rows, exact) {
  const stable = exact.map(previous => rows.find(row => samePlace(row, previous)) ?? previous)
  return [...stable, ...rows.filter(row => !stable.some(previous => samePlace(row, previous)))]
}

export async function enhancedPlaces(body, { primary, alternate, lookup, lookupShortName, globalLookup, nearby, viewport, routeLookup, relatedLookup, nativeProbe, sourceOnly, signal, onPreview }) {
  const input = body.query.trim().normalize('NFKC')
  const intent = plan(input, shortQuery(fold(input)) ? nearby : null, sourceOnly)
  intent.viewport = viewport
  intent.targetType = body.targetType
  const suggesting = body.suggest === true
  const deadline = AbortSignal.timeout(suggesting ? 4800 : 12500)
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline
  const qualified = intent.global?.country || intent.global?.city
  const directChild = intent.child?.ambiguous ? null : intent.child
  const addGlobal = !sourceOnly && !body.region && intent.global && !intent.known && !intent.building && !directChild && intent.full === intent.expanded &&
    (!localSuffix.test(intent.raw) || qualified)
  const landmarks = sourceOnly || body.region ? [] : findLandmarks(intent.global, body.language === 'en' ? 'en' : 'zh')
  const knownPoint = !sourceOnly && !body.region && intent.known?.mapPoint
  const wiki = row => placeInfo(row, { id: 'wikidata', type: 'wikidata' })
  const campus = knownPoint && placeInfo({ name: intent.known.names[0], detail: intent.known.detail, ...knownPoint }, { id: 'osm', type: 'osm', name: 'OpenStreetMap' })
  const landmarkTimeout = AbortSignal.any([bounded, AbortSignal.timeout(suggesting ? 1600 : 4200)])
  const globalTimeout = landmarks.length ? landmarkTimeout : suggesting ? bounded : AbortSignal.any([bounded, AbortSignal.timeout(8500)])
  const nativeTimeout = landmarks.length || knownPoint ? landmarkTimeout : bounded
  const withChildren = (rows, rewrite) => rows.map(row => {
    if (sourceOnly) {
      if (!body.deferChildren || suggesting || !isEastLakeName(input)) return row
      const children = [...listedScenicChildren(row, body.language),
        ...listedPlaceChildren(row, body.language).filter(item => item.group === 'water')]
      return children.length ? { ...row, children } : row
    }
    const children = listedPlaceChildren(row, body.language)
    const hints = rewrite?.subQueries?.length && rewrittenName(row, rewrite) && regionalEvidence(row, rewrite.regionHint) >= 0
      ? rewrite.subQueries : undefined
    return { ...row, ...(children.length && { children }), ...(hints && { childQueries: hints }) }
  })
  const localRows = landmarks.map(wiki)
  const preview = [...localRows]
  const progressive = sourceOnly && body.ai === true && Boolean(onPreview)
  let exactPreview = []
  const rank = (rows, plan = intent) => combine(sourceOnly && !suggesting ? rows.filter(row => row.coordinates || row.region) : rows, plan, primary)
  const publish = rows => {
    if (!onPreview || bounded.aborted || !rows.length) return
    preview.push(...rows)
    const ranked = withChildren(rank(preview))
    if (progressive) {
      if (exactPreview.length) return
      exactPreview = ranked.filter(row => row.coordinates && row.match_kind === 'exact').slice(0, body.pageSize ?? 8)
      if (!exactPreview.length) return
      onPreview(exactPreview)
    } else onPreview(ranked)
  }
  const nativeLookup = suggesting && directChild && lookupShortName ? lookupShortName : lookup
  const nativeQuery = intent.known?.query ?? directChild?.query ?? body.query
  const nativeLookupResult = Promise.resolve(nativeProbe?.query === nativeQuery ? nativeProbe.result : nativeLookup({ ...body, query: nativeQuery, provider: primary }, nativeTimeout))
    .then(result => { publish(result?.results ?? []); return result })
  const canExpandScenic = !suggesting && !intent.targetType && !intent.child && !intent.known && !intent.building && !qualified && !landmarks.length &&
    /^[\p{Script=Han}]{2,4}$/u.test(input) && !localSuffix.test(input) && !scenicSuffix.test(input)
  const shortMatches = async () => {
    if (!lookupShortName) return []
    let query, accept
    if (intent.child?.ambiguous) {
      query = intent.child.query
      accept = row => matchesListedChild(intent.child, row)
    } else if (canExpandScenic) {
      const nativeRows = (await nativeLookupResult)?.results ?? []
      if (!nativeRows.some(row => fold(row.name) === intent.term) ||
        nativeRows.some(row => scenicNameMatch(row, intent.term))) return []
      query = `${input}景区`
      accept = row => scenicNameMatch(row, intent.term)
    } else return []
    const timeout = AbortSignal.any([bounded, AbortSignal.timeout(suggesting ? 1600 : 2300)])
    const find = async query => (await lookupShortName({ ...body, query }, timeout)).results.filter(accept)
    let rows = await find(query)
    if (!rows.length && intent.child?.name && !timeout.aborted) rows = await find(intent.child.name)
    publish(rows)
    return rows
  }
  const routeTime = suggesting ? 2200 : body.ai === true && sourceOnly ? 11500 : 5200
  const routedResult = routeLookup && (!suggesting || sourceOnly)
    ? routeLookup(AbortSignal.any([bounded, AbortSignal.timeout(routeTime)]), nativeLookupResult) : null
  const [first, global, around, expanded, routed] = await Promise.allSettled([
    nativeLookupResult,
    addGlobal ? globalLookup(intent.global, globalTimeout) : [],
    !suggesting && !intent.targetType && !qualified && !intent.child && intent.near ? lookup({ ...body, provider: primary,
      scope: { mode: 'around', center: intent.near, radius: 5000 } }, AbortSignal.any([bounded, AbortSignal.timeout(2000)])) : null,
    shortMatches(),
    routedResult,
  ])
  signal?.throwIfAborted()
  const native = first.status === 'fulfilled' ? first.value : null
  const routedPlaces = routed.value
  intent.rewrite = routedPlaces?.rewrite
  const semantic = routedPlaces?.semantic
  intent.targetType ??= semantic?.targetType ?? intent.rewrite?.targetType
  const resolved = semantic?.selected.length || semantic?.intent === 'resolve'
  exactPreview = resolved ? [] : exactPreview.filter(row => matchesPlaceType(row, intent.targetType))
  const online = [...global.value ?? [], ...routedPlaces?.globalRows ?? []]
  const mapped = [...new Map([...online, ...landmarks.map(landmark => ({
    ...online.find(row => row.wikidata_id === landmark.wikidata_id), ...landmark,
  }))].map(row => [row.wikidata_id, row])).values()].map(wiki)
  let records = [...native?.results ?? [], ...mapped, ...around.value?.results ?? [], ...expanded.value ?? [], ...routedPlaces?.rows ?? [],
    ...(suggesting && campus ? [campus] : [])]
  const water = !sourceOnly && !body.region && listedWaterReference(directChild)
  if (water && !records.some(row => matchesListedChild(directChild, row))) {
    records.push({ ...placeInfo(water, { id: 'wuhan-environment', name: '武汉市生态环境局' }), coordinate_system: null })
  }
  const aiRows = routedPlaces?.aiRows ?? []
  let rows = rank([...records, ...aiRows])
  if (suggesting) return { results: rows.filter(row => (row.coordinates || row.poiId || row.region) &&
      (!completePlace.test(intent.raw) || row.match_kind !== 'possible')).slice(0, body.pageSize) }
  if (campus && !rows.some(row => matchesKnownBuilding(intent.known, row))) {
    records.push(campus)
    rows = rank([...records, ...aiRows])
  }
  const effective = () => rows[0] && ['exact', 'alias'].includes(rows[0].match_kind) &&
    (!intent.known || matchesKnownBuilding(intent.known, rows[0]))
  if (!resolved && !intent.targetType && !effective() && !bounded.aborted) {
    const variant = intent.variants[1]
    const spelling = variant ? { query: variant } : native?.type === 'amap' ? { scope: { mode: 'tips' } } : null
    const alternateQuery = qualified ? intent.global.term : variant ?? body.query
    const retries = sourceOnly ? providerPlaceRetries(input).map(query => ({ ...body, query, provider: primary })) : []
    const requests = [
      spelling && native && native.type !== 'nominatim' && !qualified && { ...body, ...spelling, provider: primary },
      alternate && { ...body, query: alternateQuery, provider: alternate },
      ...retries,
    ].filter(Boolean)
    const alternatives = await Promise.allSettled(requests.map(request => lookup(request, bounded)))
    records = records.concat(alternatives.flatMap(result => result.status === 'fulfilled' ? result.value.results : []))
    rows = rank([...records, ...aiRows])
  }
  signal?.throwIfAborted()
  if (body.exactFallback && !resolved) rows = rows.filter(row => ['exact', 'alias'].includes(row.match_kind))
  if (resolved) rows = semantic.selected.map(row => ({ ...row, match_kind: 'semantic' }))
  if (!rows.length && !native && first.status === 'rejected') throw first.reason
  const size = native?.pageSize ?? body.pageSize ?? 8
  const paging = native && !qualified && !intent.targetType && !resolved ? { ...native, total: rows.every(row => row.source.id === native.provider) ? native.total : null }
    : { page: 1, pageSize: size, total: null, hasMore: false, nextPage: null, pagination: 'limited' }
  const fallback = !native && rows[0]?.source.id !== primary ? rows[0]?.source : undefined
  const mixed = rows.some(row => row.source.id !== primary)
  if (exactPreview.length) rows = preserveExactPreview(rows, exactPreview)
  const ai = routedPlaces?.ai
  if (ai && ai.status !== 'fallback') {
    const ranked = rank(records, { ...intent, rewrite: routedPlaces.ruleRewrite })
    const original = exactPreview.length ? preserveExactPreview(ranked, exactPreview) : ranked
    ai.added = rows.filter(row => !original.some(previous => samePlace(row, previous))).length
    ai.topChanged = Boolean(rows[0] && (!original[0] || !samePlace(rows[0], original[0])))
    if (progressive && rows.length) onPreview(rows.slice(0, size), { ai })
  }
  const parent = rows.find(row => ['exact', 'alias', 'semantic'].includes(row.match_kind)) ??
    rows.find(row => row.match_kind === 'fragment' && largePlace.test(row.name))
  const proposed = intent.rewrite
  const childQueries = parent && proposed?.subQueries?.length && (rewrittenName(parent, proposed) ||
    parent.match_kind === 'exact' && !proposed.canonicalQueries.length && regionalEvidence(parent, proposed.regionHint) >= 0)
    ? proposed.subQueries : undefined
  const deferEastLake = body.deferChildren && isEastLakeName(input)
  const relatedPlaces = !deferEastLake && relatedLookup && parent && !intent.targetType && semantic?.intent !== 'resolve' ? await relatedLookup(parent, childQueries, [...records, ...aiRows],
    AbortSignal.any([bounded, AbortSignal.timeout(2600)])) : []
  const relatedSuggestions = !deferEastLake && relatedLookup && parent?.source?.type === 'amap' && !intent.targetType && semantic?.intent !== 'resolve'
    ? listedScenicChildren(parent, body.language) : []
  rows.push(...relatedPlaces.filter(child => !rows.some(row => samePlace(row, child))))
  if (exactPreview.length) rows = preserveExactPreview(rows, exactPreview)
  signal?.throwIfAborted()
  rows = withChildren(rows, intent.rewrite)
  const candidates = body.candidatePool && (mixed || !paging.hasMore || sourceOnly) ? rows : undefined
  return { ...paging, provider: native?.provider ?? primary, type: native?.type ?? rows[0]?.source.type, results: rows.slice(0, size),
    ...(sourceOnly && { sourceOnly }),
    ...(intent.targetType && { targetType: intent.targetType }),
    ...((semantic?.intent === 'resolve' || body.exactFallback) && !rows.length && { unresolved: true }),
    ...(routedPlaces?.status && { aiStatus: routedPlaces.status }),
    ...(ai && { ai }),
    ...((relatedPlaces.length || relatedSuggestions.length) && { relatedPlaces, relatedSuggestions, relatedParent: parent, relatedTo: parent.name }),
    ...(candidates && { candidates }),
    ...(fallback && { fallback, fallbackReason: first.status === 'rejected' ? first.reason.code : undefined }) }
}
