export { amapResults } from './amap-scope.js'
import { IncomingMessage } from 'node:http'
import { amapResults, inAmapRegion, scopedAmapRequest } from './amap-scope.js'
import { PANEL_HEADER, PLACE_ALIAS_FILE } from './constants.js'
import { sendJson } from './http.js'
import { PROVIDER_PRESETS } from '../shared/provider-presets.js'
import { placeQuery } from '../shared/place-text.js'
import { templateResults, renderParams } from './provider-template.js'
import { createProviderStore, entryNeedsKey, placeCapabilities, geocodes, fetchConnection } from './provider-store.js'
import { createReverseGeocoder } from './reverse-geocode.js'
import { enhancedPlaces, placeInfo } from './places-enhanced.js'
import { osmAliases, providerAliases } from './place-aliases.js'
import { childGlobalPlaces, globalPlaceIntent, relatedGlobalPlaces, searchGlobalPlaces } from './global-place-search.js'
import { includePlaceReferences } from './place-reference.js'
import { createNearbyAnalysis } from './place-nearby.js'
import { listedChildIntent, matchesListedChild } from './place-children.js'
import { distanceKm, placeBounds, retrieveRoutedPlaces, viewportFocus } from './place-routing.js'
import { spatialPlaceChildren } from './place-spatial-children.js'
import { probeExternalPlaceModel } from './place-rewrite.js'
import { explicitPlaceType, naturalPlaceQuery } from './place-fuzzy.js'
import { findSavedAliases, updateSavedAlias } from './saved-place-aliases.js'
import { amapInternationalSearch, internationalCountry } from './amap-international.js'
import { searchSelectedProvider } from './place-search-flow.js'
import { createPlaceSupplementQueue } from './place-supplement-queue.js'
export { DEFAULT_ENABLED, PLACE_TYPES, normalizePlaceConfig, validateProviders, listMapConnections, resolveConnection, getMapCatalog, saveMapCatalog, fetchConnection } from './provider-store.js'

const limit = 8
const USER_AGENT = 'DSH-Digital-Earth (+https://github.com/CVEO/dsh-digital-earth)'

const list = value => Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : []
const label = value => typeof value === 'string' ? value.trim().slice(0, 400) : ''
const fail = (status, code) => Object.assign(new Error(code), { status, code })
const unique = parts => [...new Set(parts.map(label).filter(Boolean))].join(' · ')

function coords(parts, ranges) {
  if (!Array.isArray(parts) || parts.length !== ranges.length) return null
  const values = parts.map(value => (typeof value === 'number' || label(value)) ? Number(value) : NaN)
  return values.every((n, i) => Number.isFinite(n) && Math.abs(n) <= ranges[i]) ? values : null
}

function bounds(parts) {
  const values = coords(parts, [180, 90, 180, 90])
  if (!values) return null
  const [west, south, east, north] = values
  return east > west && north > south ? { west, south, east, north } : null
}

function nearbyPlaceContext(body, viewport) {
  const coordsPair = coords(list(body.nearby), [180, 90])
  if (!coordsPair || body.region) return null
  if (!Object.hasOwn(body, 'viewport')) return coordsPair
  return viewport && distanceKm({ lon: coordsPair[0], lat: coordsPair[1] }, viewport) <= viewport.radius ? coordsPair : null
}

function mapPlaceType(type) {
  return type === 'city' ? { placeType: 'city' }
    : ['state', 'county', 'district', 'town', 'village', 'municipality', 'hamlet'].includes(type) ? { placeType: 'locality' } : {}
}

export function tiandituResults(data, pageSize = limit) {
  const status = String(list(data?.status)[0]?.infocode ?? '')
  if (status === '3001') return []
  if (status !== '1000') throw fail(502, 'provider')
  const rows = []
  for (const a of [...list(data.area), ...list(data.pois)]) {
    const point = coords(label(a?.lonlat).split(','), [180, 90])
    if (!point || !label(a.name)) continue
    rows.push({ name: label(a.name), detail: unique([a.province, a.city, a.county, a.address]), lon: point[0], lat: point[1], bbox: bounds(label(a.bound).split(',')),
      countryCode: 'CN', city: label(a.city), regionLabel: unique([a.province, a.city, a.county]),
      aliases: providerAliases(a.alias, a.short_name) })
  }
  if (!rows.length && Number(data.resultType) === 2) {
    const seen = new Set()
    for (const stats of list(data.statistics)) {
      for (const city of [...list(stats.priorityCitys), ...list(stats.allAdmins)]) {
        const region = String(city?.adminCode ?? '')
        if (!/^\d{9}$/.test(region) || !label(city.name) || seen.has(region)) continue
        seen.add(region)
        rows.push({ name: label(city.name), region })
      }
    }
  }
  return rows.slice(0, pageSize)
}

/** Photon：GeoJSON FeatureCollection，`extent` 顺序是 [west, north, east, south]。 */
export function photonResults(data, pageSize = limit) {
  if (!Array.isArray(data?.features)) throw fail(502, 'provider')
  const rows = []
  for (const feature of data.features) {
    const props = feature?.properties ?? {}
    const point = coords(feature?.geometry?.coordinates, [180, 90])
    const name = label(props.name) || label(props.street) || label(props.city)
    if (!point || !name) continue
    const [west, north, east, south] = Array.isArray(props.extent) ? props.extent : []
    const detail = unique([props.street, props.district, props.city, props.state, props.country].filter(part => label(part) !== name))
    rows.push({ name, detail, lon: point[0], lat: point[1], bbox: bounds([west, south, east, north]),
      countryCode: label(props.countrycode).toUpperCase(), city: label(props.city), regionLabel: unique([props.state, props.city, props.district, props.country]),
      typeLabel: label(props.type), ...mapPlaceType(props.type), aliases: osmAliases(props.extra) })
  }
  return rows.slice(0, pageSize)
}

export function osmResults(data, pageSize = limit) {
  if (!Array.isArray(data)) throw fail(502, 'provider')
  const rows = []
  for (const place of data) {
    const point = coords([place?.lon, place?.lat], [180, 90])
    const display = label(place?.display_name)
    const name = label(place?.name) || display.split(',')[0]
    if (!point || !name) continue
    const [s, n, w, e] = Array.isArray(place.boundingbox) ? place.boundingbox : []
    const detail = display.startsWith(name + ',') ? display.slice(name.length + 1).trim() : display === name ? '' : display
    const address = place.address
    const city = label(address?.city || address?.town || address?.municipality)
    rows.push({ name, detail, lon: point[0], lat: point[1], bbox: bounds([w, s, e, n]),
      countryCode: label(address?.country_code).toUpperCase(), city,
      regionLabel: unique([address?.state, city, address?.county || address?.city_district, address?.country]),
      typeLabel: label(place.type), ...mapPlaceType(place.addresstype), aliases: osmAliases(place.namedetails) })
  }
  return rows.slice(0, pageSize)
}

const publicPlaceEndpoint = address => ['nominatim.openstreetmap.org', 'photon.komoot.io', 'www.wikidata.org'].includes(new URL(address).hostname.toLowerCase().replace(/\.$/, ''))
function standardPlaceProvider(entry) {
  const builtInUrl = PROVIDER_PRESETS[entry.type].url
  return !entry.template && builtInUrl && new URL(entry.url).origin === new URL(builtInUrl).origin
}

async function lookupWikidata(fetchImpl, intent, signal, entityCache = null) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(4800)].filter(Boolean))
  try { return await searchGlobalPlaces(fetchImpl, intent, deadline, { wikipedia: false, strict: true, entityCache }) }
  catch (error) {
    signal?.throwIfAborted()
    const timedOut = deadline.aborted || error.name === 'TimeoutError' || error.cause?.code === 'UND_ERR_CONNECT_TIMEOUT'
    throw fail(timedOut ? 504 : 502, timedOut ? 'wikidataTimeout' : 'wikidataNetwork')
  }
}

const resultParsers = { tianditu: tiandituResults, amap: amapResults, photon: photonResults, nominatim: osmResults }

async function readInput(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk)
    if (size > 2 * 1024 * 1024) throw fail(413, 'input')
    chunks.push(Buffer.from(chunk))
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()) }
  catch { throw fail(400, 'input') }
}

function placeRequestSignal(req, res) {
  if (!(req instanceof IncomingMessage) || Object.hasOwn(req, 'signal')) return req.signal
  // IncomingMessage.signal also aborts after normal request-body consumption.
  const controller = new AbortController()
  res.once('close', () => { if (!res.writableFinished) controller.abort() })
  return controller.signal
}

// The public service sets one rate limit for the entire application. All
// connections and protocols pointing to it must compete for the same slot.
let publicNominatimAt = 0

async function lookupInternational({ entry, query, country, key, language, signal, fetchImpl }) {
  const rows = await amapInternationalSearch({ query, country, key, language: language === 'zh' ? 'zh' : 'en', signal,
    fetch: (url, init) => fetchConnection(entry, url, init, fetchImpl) })
  return { results: rows.map(row => placeInfo(row, { id: entry.id, type: entry.type, name: entry.name })) }
}

async function sendNearbyAnalysis(res, body, nearbyAnalysis, lookup, signal) {
  if (body.preview !== true) return sendJson(res, 200, await nearbyAnalysis(body, lookup, signal))
  let streaming = false
  const publish = preview => {
    if (signal?.aborted) return
    if (!streaming) res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' })
    streaming = true
    res.write(JSON.stringify({ preview }) + '\n')
  }
  try {
    const result = await nearbyAnalysis(body, lookup, signal, publish)
    return streaming ? res.end(JSON.stringify(result) + '\n') : sendJson(res, 200, result)
  } catch (err) {
    if (!streaming) throw err
    return res.end(JSON.stringify({ error: err.code || 'provider' }) + '\n')
  }
}

const scopedWikidataFetch = (entry, fetchImpl, fallback) => !entry ? fallback : (url, init) => {
  const endpoint = url.hostname === 'www.wikidata.org' ? Object.assign(new URL(entry.url), { search: url.search }) : new URL(url)
  return fetchConnection(entry, endpoint, init, fetchImpl)
}

export function createPlaceService(options = {}) {
  const { fetchImpl = fetch, now = Date.now, aliasFile = PLACE_ALIAS_FILE, rewrite, aiModels, externalModels, sourceOnly = true } = options
  let aliasesWrite = Promise.resolve()
  let cache = new Map()
  let configRevision = 0
  const mirrorRequests = new Map()
  const amapSupplements = createPlaceSupplementQueue()
  const store = createProviderStore(options)
  const { describe, defaultProvider, keyOf } = store
  const wikiFetch = entry => (url, init) => fetchConnection(entry, url, init, fetchImpl)
  const globalFetch = (url, init) => fetchConnection({ proxy: PROVIDER_PRESETS.photon.proxy }, url, init, fetchImpl)
  const nearbyAnalysis = createNearbyAnalysis(globalFetch, now)
  const globalCache = new Map()
  const entityCache = new Map()
  async function globalLookup(intent, signal, entry, strict = Boolean(entry)) {
    const key = JSON.stringify([entry?.url, entry?.proxy, strict, intent.term, intent.full, intent.language, intent.country?.code, intent.city?.id])
    const hit = globalCache.get(key)
    if (hit && hit.expires > now()) return hit.rows
    const scoped = scopedWikidataFetch(entry, fetchImpl, globalFetch)
    const rows = await (strict ? lookupWikidata(scoped, intent, signal, entityCache) : searchGlobalPlaces(scoped, intent, signal, { entityCache }))
    globalCache.set(key, { rows, expires: now() + (rows.length ? 3600000 : 60000) })
    if (globalCache.size > 128) globalCache.delete(globalCache.keys().next().value)
    return rows
  }
  async function rateLimitNominatim(url) {
    if (url.hostname.toLowerCase().replace(/\.$/, '') === 'nominatim.openstreetmap.org') {
      if (now() < publicNominatimAt) throw fail(429, 'rate')
      publicNominatimAt = now() + 1100
    } else {
      if (now() < (mirrorRequests.get(url.origin) ?? 0)) throw fail(429, 'rate')
      mirrorRequests.set(url.origin, now() + 1100)
    }
  }
  const footprintEndpoint = (options.env ?? process.env).DSH_OSM_FOOTPRINT_URL
  const reverse = createReverseGeocoder({ store, keyOf, fetchImpl, rateLimitNominatim, footprintEndpoint, now })

  function requestUrl(entry, query, region, language, page, pageSize, within) {
    let url
    try { url = new URL(entry.url) } catch { throw fail(502, 'provider') }
    const params = entry.template?.params ?? PROVIDER_PRESETS[entry.type].params
    const fields = renderParams(params, { query, language, key: keyOf(entry), limit: pageSize })
    const request = {}
    if (entry.template?.method === 'POST') {
      request.method = 'POST'
      request.body = entry.template.encoding === 'form' ? fields : JSON.stringify(Object.fromEntries(fields))
    } else {
      for (const [name, value] of fields) url.searchParams.set(name, value)
    }
    if (!entry.template && entry.type === 'tianditu') {
      const scope = region ? { queryType: 12, specify: region } : { queryType: 1, level: 12, mapBound: '-180,-90,180,90' }
      url.searchParams.set('postStr', JSON.stringify({ keyWord: query, ...scope, start: (page - 1) * pageSize, count: pageSize }))
    }
    if (!entry.template && entry.type === 'amap') {
      const v5 = /\/v5\/place\/text\/?$/.test(url.pathname)
      if (v5) for (const key of ['page', 'offset', 'extensions']) url.searchParams.delete(key)
      url.searchParams.set(v5 ? 'page_num' : 'page', String(page))
      url.searchParams.set(v5 ? 'page_size' : 'offset', String(pageSize))
      if (region) {
        url.searchParams.set(v5 ? 'region' : 'city', region)
        url.searchParams.set(v5 ? 'city_limit' : 'citylimit', 'true')
      }
    }
    if (entry.type === 'photon') {
      if (language === 'en') url.searchParams.set('lang', 'en')
      if (placeBounds(within)) url.searchParams.set('bbox', within.join(','))
    }
    if (!entry.template && entry.type === 'nominatim') {
      url.searchParams.set('namedetails', '1')
      url.searchParams.set('addressdetails', '1')
    }
    const parse = entry.template ? templateResults(entry.template, pageSize) : data => resultParsers[entry.type](data, pageSize)
    return { url, request, parse }
  }

  async function searchSingle(body, requestSignal, interactive, configOverride) {
    const startedAtRevision = configRevision
    const query = typeof body?.query === 'string' ? body.query.trim() : ''
    const poiId = body?.poiId
    if ((!query && !poiId && !body.scope?.types) || query.length > 160 || (poiId !== undefined && (body.scope || typeof poiId !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(poiId)))) throw fail(400, 'input')
    const page = body.page ?? 1
    const pageSize = body.pageSize ?? limit
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 25) throw fail(400, 'input')

    const language = body.language === 'zh' ? 'zh' : 'en'
    const config = configOverride ?? await store.get()
    const wanted = body?.provider === undefined || body?.provider === '' ? '' : label(body.provider)
    if (wanted && !config.providers.some((entry) => entry.id === wanted)) throw fail(400, 'input')
    const resolved = wanted || defaultProvider(config)
    const entry = config.providers.find((item) => item.id === resolved)
    // Only enabled providers are queried; the panel also filters its list, so
    // this is the guard for a stale client or a hand-written request.
    if (!entry || !entry.enabled || !geocodes(entry)) throw fail(400, 'disabled')
    if (!interactive && publicPlaceEndpoint(entry.url)) throw fail(403, 'interactive_only')
    // Region refine is adapter specific: Tianditu takes a 9-digit adcode, Amap a 6-digit city code.
    const regionText = body.region == null || body.region === '' ? null : String(body.region)
    if (regionText && !(entry.type === 'tianditu' ? /^\d{9}$/.test(regionText) : entry.type === 'amap' ? /^\d{6}$/.test(regionText) : false)) throw fail(400, 'input')
    if (entryNeedsKey(entry) && !keyOf(entry)) {
      throw Object.assign(fail(409, 'key'), { provider: entry.id, need: entry.type === 'amap' ? 'web_service_key' : 'service_key' })
    }
    if (entry.type === 'wikidata') {
      if (body.scope || poiId || page !== 1) throw fail(400, 'input')
      const intent = globalPlaceIntent(query)
      const rows = intent ? await globalLookup(intent, requestSignal, entry) : []
      const results = rows.slice(0, pageSize).map(row => placeInfo(row, { id: entry.id, type: entry.type, name: entry.name }))
      return { provider: entry.id, type: entry.type, results, page, pageSize, total: null, hasMore: false,
        nextPage: null, pagination: 'limited' }
    }
    const scope = poiId ? { mode: 'poi', poiId } : body.scope
    const paging = !entry.template && (entry.type === 'tianditu' || entry.type === 'amap' && (!scope || ['around', 'polygon'].includes(scope.mode)))
    const start = (page - 1) * pageSize
    const maxResults = entry.type === 'amap' && paging ? Math.min(200, 100 * pageSize) : null
    if (page !== 1 && (!paging || maxResults !== null && start >= maxResults)) throw fail(400, 'page')
    const within = entry.type === 'photon' && !entry.template && placeBounds(body.within) ? body.within : null
    const { url, request, parse } = scope
      ? scopedAmapRequest(entry, query, scope, keyOf(entry), pageSize, amapResults, { page, region: regionText })
      : requestUrl(entry, query, regionText, language, page, pageSize, within)
    const cacheKey = JSON.stringify([entry.id, query, regionText, language, scope, page, pageSize, within])
    const queryCache = cache
    const hit = queryCache.get(cacheKey)
    const format = value => body.enhanced === true ? { ...value,
      results: value.results.map(row => placeInfo(row, { id: entry.id, type: entry.type, name: entry.name })) } : value
    if (hit && hit.expires > now()) return format(hit.value)
    if (entry.type === 'nominatim' || url.hostname.toLowerCase().replace(/\.$/, '') === 'nominatim.openstreetmap.org') await rateLimitNominatim(url)
    const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json' }
    if (request.method === 'POST' && entry.template.encoding !== 'form') headers['content-type'] = 'application/json'
    const timeout = AbortSignal.timeout(12000)
    const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout
    const response = await fetchConnection(entry, url, { ...request, headers, redirect: 'error', signal }, fetchImpl)
    if (response.status === 429) throw fail(429, 'rate')
    if (entry.type === 'tianditu' && response.status === 418) throw fail(418, 'tiandituBlocked')
    if (PROVIDER_PRESETS[entry.type].needsKey && [401, 403].includes(response.status)) throw fail(403, 'denied')
    if (PROVIDER_PRESETS[entry.type].needsKey && response.status === 400) throw fail(400, 'rejected')
    if (!response.ok) throw fail(502, 'provider')
    const data = await response.json()
    let rows = parse(data)
    const regionList = entry.type === 'tianditu' && Number(data.resultType) === 2
    const canPage = paging && !regionList
    const rawLength = entry.type === 'amap' ? list(data.pois).length : list(data.pois).length + list(data.area).length
    if (regionText && entry.type === 'amap' && !entry.template) {
      // Text requests set citylimit upstream. Other adapters must confirm a district code.
      rows = rows.filter(row => row.adcode ? inAmapRegion(row.adcode, regionText) : !scope)
    }
    if (maxResults !== null) rows = rows.slice(0, maxResults - start)
    const countKnown = canPage && (entry.type === 'tianditu' || entry.type === 'amap' && !url.pathname.includes('/v5/'))
    const reported = countKnown && /^\d+$/.test(String(data.count ?? '')) ? Number(data.count) : null
    const total = Number.isSafeInteger(reported) && reported >= (rawLength ? start + rawLength : 0) ? reported : null
    const capped = maxResults !== null && page * pageSize >= maxResults
    const hasMore = !canPage || capped || rawLength < pageSize ? false : total == null ? null : page * pageSize < total
    const value = {
      provider: entry.id, type: entry.type, results: rows, page, pageSize, total, hasMore,
      ...(maxResults !== null && { maxResults }),
      nextPage: hasMore === false ? null : page + 1, pagination: canPage ? 'pages' : 'limited',
    }
    if (entry.type !== 'amap' && startedAtRevision === configRevision) {
      queryCache.set(cacheKey, { value, expires: now() + 86400000 })
      if (queryCache.size > 256) queryCache.delete(queryCache.keys().next().value)
    }
    return format(value)
  }

  async function search(body, signal, interactive = false, onPreview) {
    if (body?.enhanced !== true || !interactive) return searchSingle(body, signal, interactive)
    const original = body?.query
    if (typeof body?.query === 'string' && body.query.length <= 160 && !body.poiId && (!body.scope || body.scope.mode === 'tips')) {
      const query = placeQuery(body.query)
      body = { ...body, query: sourceOnly && !body.scope ? naturalPlaceQuery(query) : query }
    }
    if (body?.singleProvider || body?.scope || body?.poiId || (body?.page ?? 1) !== 1 ||
      typeof body?.query !== 'string' || !body.query.trim() || body.query.length > 160 ||
      (body.pageSize != null && (!Number.isSafeInteger(body.pageSize) || body.pageSize < 1 || body.pageSize > 25))) return searchSingle(body, signal, interactive)
    const config = await store.get()
    const primary = body.provider || defaultProvider(config)
    const entry = config.providers.find(source => source.id === primary && source.enabled && geocodes(source))
    if (!entry || !(standardPlaceProvider(entry) || entry.type === 'wikidata')) return searchSingle(body, signal, interactive, config)
    const saved = body.region ? [] : await findSavedAliases(aliasFile, body.query, body.pageSize ?? limit)
    if (sourceOnly || entry.type === 'wikidata') {
      body = { ...body, targetType: explicitPlaceType(body.query) }
      const viewport = body.region ? null : viewportFocus(body.viewport)
      const nearby = nearbyPlaceContext(body, viewport)
      const lookup = async (request, deadline) => {
        if (request.scope?.mode === 'around' && entry.type !== 'amap') return null
        if (entry.type === 'amap' && internationalCountry(request.country)) return lookupInternational({ ...request, entry,
          key: keyOf(entry), language: body.language, signal: deadline, fetchImpl })
        const find = scope => searchSingle({ ...request, scope, enhanced: true, language: body.language, provider: primary, region: body.region }, deadline, true, config)
        if (request.scope || !request.targetType || entry.type !== 'amap') return find(request.scope)
        const areas = await find({ mode: 'district' })
        return request.targetType === 'city' || areas.results.length || deadline.aborted ? areas : find()
      }
      const supplement = entry.type === 'amap' ? (request, deadline) => amapSupplements(() => lookup(request, deadline), deadline,
        { waitForCooldown: true }) : lookup
      const result = await searchSelectedProvider(body, { entry, original, saved, lookup, supplement, viewport, nearby, rewrite, signal, onPreview })
      return entry.type === 'amap' ? includePlaceReferences(body, result) : result
    }
    if (saved.length) return { provider: primary, type: entry.type, results: saved, page: 1, pagination: 'limited' }
    const wiki = config.providers.find(source => source.id === 'wikidata' && source.enabled)
    const wikiGlobal = wiki && ((intent, deadline) => globalLookup(intent, deadline, wiki, false))
    const amap = config.providers.find(source => source.enabled && source.type === 'amap' && standardPlaceProvider(source) && keyOf(source))
    const lookupShortName = amap && !body.region && ((request, deadline) => searchSingle({ ...request, provider: amap.id }, deadline, interactive, config))
    const nearby = Array.isArray(body.nearby) && body.nearby.length === 2 && body.nearby.every(Number.isFinite) &&
      Math.abs(body.nearby[0]) <= 180 && Math.abs(body.nearby[1]) <= 90 ? body.nearby : null
    if (body.suggest === true) {
      const lookup = placeCapabilities(entry).scopes?.includes('tips') && keyOf(entry)
        ? (request, deadline) => searchSingle({ ...request, scope: { mode: 'tips' } }, deadline, interactive, config)
        : () => null
      return enhancedPlaces({ ...body, pageSize: 5 }, { primary, lookup, lookupShortName, globalLookup: wikiGlobal, nearby, signal })
    }
    const available = config.providers.filter(source => source.id !== primary && source.enabled &&
      ['photon', 'amap', 'tianditu'].includes(source.type) && standardPlaceProvider(source) &&
      (!entryNeedsKey(source) || keyOf(source)))
    const preference = entry.type === 'tianditu' ? 'amap' : 'photon'
    const alternate = body.region ? null : (available.find(source => source.type === preference) ?? available[0])?.id
    const viewport = body.region ? null : viewportFocus(body.viewport)
    const lookup = (request, deadline) => request.scope?.mode === 'around' && entry.type !== 'amap'
      ? null : searchSingle(body.region ? { ...request, region: body.region, provider: primary } : request, deadline, interactive, config)
    const providers = [entry, ...available, ...config.providers.filter(source => source.type === 'nominatim' && source.enabled &&
      standardPlaceProvider(source) && !publicPlaceEndpoint(source.url))].filter(source =>
      (!entryNeedsKey(source) || keyOf(source)) && !(source.type === 'nominatim' && publicPlaceEndpoint(source.url)))
    const global = body.region ? null : wikiGlobal
    const routeLookup = (rewrite || viewport) && !body.mode ? deadline => retrieveRoutedPlaces(body, {
      rewrite: body.ai !== false && rewrite?.({ ...body, viewport }, deadline), providers: body.region ? [entry] : providers, viewport, primary, lookup, globalLookup: global ?? (() => []), signal: deadline,
    }) : null
    return enhancedPlaces(body, { primary, alternate, nearby, viewport, routeLookup, lookupShortName, globalLookup: global, signal, onPreview, lookup })
  }

  async function places(req, res) {
    if (req.headers?.[PANEL_HEADER] !== '1') return sendJson(res, 403, { error: 'forbidden' })
    try {
      if (req.method === 'GET') {
        const params = new URL(req.url ?? '/', 'http://localhost').searchParams
        if (params.has('models')) return sendJson(res, 200, aiModels ? await aiModels.list() : { groups: [], selected: null })
        if (params.has('externalModels')) return sendJson(res, 200, { models: await externalModels?.list() ?? [] })
        return sendJson(res, 200, describe(await store.get()))
      }
      if (!['POST', 'PUT'].includes(req.method)) throw fail(405, 'method')
      const requestSignal = placeRequestSignal(req, res)
      const body = await readInput(req)

      if (req.method === 'PUT') {
        const result = await store.update(body)
        configRevision += 1
        cache = new Map()
        globalCache.clear()
        entityCache.clear()
        reverse.clearCache()
        return sendJson(res, 200, result)
      }

      if (body?.mode === 'reverse') {
        const result = await reverse.lookup(body, requestSignal, () => configRevision)
        return sendJson(res, 200, result)
      }

      if (body?.mode === 'setAiModel') {
        const selected = await aiModels?.choose(body.selection)
        if (!selected) throw fail(400, 'input')
        return sendJson(res, 200, { selected })
      }

      if (body?.mode === 'saveExternalPlaceModel' || body?.mode === 'removeExternalPlaceModel') {
        const adding = body.mode === 'saveExternalPlaceModel'
        const changed = adding ? await externalModels?.save(body.model) : await externalModels?.remove(body.id)
        if (!changed) throw fail(400, 'input')
        return sendJson(res, 200, { models: await externalModels.list(), ...(adding && { selection: changed }) })
      }

      if (body?.mode === 'probeExternalPlaceModel') {
        const model = await externalModels?.entry(body.id)
        if (!model) throw fail(400, 'input')
        return sendJson(res, 200, await probeExternalPlaceModel(model, requestSignal, fetchImpl))
      }

      if (body?.mode === 'related') {
        if (sourceOnly) return sendJson(res, 200, { results: [] })
        if (!Array.isArray(body.ids)) throw fail(400, 'input')
        const wiki = (await store.get()).providers.find(source => source.id === 'wikidata' && source.enabled)
        if (!wiki) throw fail(400, 'disabled')
        return sendJson(res, 200, { results: await relatedGlobalPlaces(wikiFetch(wiki), body.ids, body.language, requestSignal) })
      }

      if (body?.mode === 'children') {
        if (sourceOnly) return sendJson(res, 200, { results: [] })
        if (!Array.isArray(body.ids)) throw fail(400, 'input')
        const wiki = (await store.get()).providers.find(source => source.id === 'wikidata' && source.enabled)
        if (!wiki) throw fail(400, 'disabled')
        const rows = await childGlobalPlaces(wikiFetch(wiki), body.ids, body.language, requestSignal)
        return sendJson(res, 200, { results: rows.map(row => placeInfo(row, { id: 'wikidata', type: 'wikidata' })) })
      }

      if (body?.mode === 'nearbyAnalysis') {
        const config = await store.get()
        const eligible = entry => entry.enabled && entry.type === 'amap' && standardPlaceProvider(entry) && keyOf(entry)
        const amap = config.providers.find(entry => entry.id === body.provider && eligible(entry)) ?? config.providers.find(eligible)
        const lookup = amap && Object.assign((query, scope, deadline, page) => amapSupplements(() => searchSingle({
          query, scope, provider: amap.id, enhanced: true, page, pageSize: 25, language: body.language,
        }, deadline, true, config), deadline, { spacing: 300, waitForCooldown: true }), { providerId: amap.id })
        return await sendNearbyAnalysis(res, body, nearbyAnalysis, lookup, requestSignal)
      }

      if (body?.mode === 'spatialChildren') {
        const config = await store.get()
        const providers = config.providers.filter(entry => entry.enabled && ['amap', 'photon'].includes(entry.type) &&
          (!sourceOnly || entry.id === body.provider) && standardPlaceProvider(entry) && (!entryNeedsKey(entry) || keyOf(entry)))
          .sort((a, b) => Number(b.id === body.provider) - Number(a.id === body.provider))
        const rows = await spatialPlaceChildren(body.parent, { providers, language: body.language,
          lookup: (request, signal) => searchSingle(request, signal, true, config),
          signal: AbortSignal.any([requestSignal, AbortSignal.timeout(3800)].filter(Boolean)) })
        return sendJson(res, 200, { results: rows })
      }

      if (body?.mode === 'listedChild') {
        const child = typeof body.query === 'string' && listedChildIntent(body.query)
        if (!child) throw fail(400, 'input')
        const result = await search({ ...body, query: child.query, enhanced: true }, requestSignal, true)
        let match = result.results.find(row => matchesListedChild(child, row))
        if (!match && child.name !== child.query) {
          const retry = await searchSingle({ ...body, query: child.name, enhanced: true }, requestSignal, true).catch(() => null)
          match = retry?.results.find(row => matchesListedChild(child, row))
        }
        return sendJson(res, 200, match ? { results: [match], located: true } : result)
      }

      if (body?.mode === 'saveAlias' || body?.mode === 'removeAlias') {
        const update = aliasesWrite.then(() => updateSavedAlias(aliasFile, body.alias, body.place, body.mode === 'removeAlias'))
        aliasesWrite = update.catch(() => {})
        if (!await update) throw fail(400, 'input')
        return sendJson(res, 200, { saved: body.mode === 'saveAlias' })
      }

      if (body?.probe === true) {
        const config = await store.get()
        const entry = config.providers.find(item => item.id === body.provider && item.enabled)
        if (!entry || (geocodes(entry) && entry.type !== 'wikidata')) throw fail(400, 'input')
        if (entry.type === 'ion' && !keyOf(entry)) throw fail(409, 'key')
        const ion = entry.type === 'ion'
        const endpoint = new URL(entry.url)
        let target = endpoint
        if (entry.type === 'wikidata') target.search = 'action=query&meta=siteinfo&format=json'
        else if (ion) target = new URL('v1/assets', entry.url.replace(/\/?$/, '/'))
        else {
          const catalog = config.mapCatalog || {}
          const maps = [...(catalog.imagery || []), ...(catalog.terrain || []), ...(catalog.rasterOverlays || [])]
          const source = maps.find(item => item.connectionId === entry.id && item.url && ['xyz', 'arcgis'].includes(item.type))
          if (source) {
            const sample = new URL(source.url.replace(/\{(?:z|x|y|reverseY)\}/gi, '0').replace('{s}', source.subdomains?.[0] || '0'))
            const scope = endpoint.pathname.replace(/\/$/, '')
            if (sample.origin === endpoint.origin && (sample.pathname === scope || sample.pathname.startsWith(scope + '/'))) {
              target = sample
              for (const [name, value] of target.searchParams) if (value === '{key}') target.searchParams.set(name, keyOf(entry))
            }
          }
          if (/\/(MapServer|ImageServer)\/?$/i.test(target.pathname)) target.searchParams.set('f', 'pjson')
        }
        const response = await fetchConnection(entry, target, {
          method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(12000),
          headers: ion ? { Authorization: `Bearer ${keyOf(entry)}` } : {},
        }, fetchImpl)
        if (!ion && target.searchParams.get('f') === 'pjson' && response.ok) {
          const metadata = await response.json()
          if (metadata.error || !metadata.currentVersion) throw fail(502, 'provider')
        } else await response.body?.cancel()
        if (ion && [403, 404].includes(response.status)) return sendJson(res, 200, { catalogUnavailable: true })
        if (response.status === 401 || response.status === 403) throw fail(403, 'denied')
        if (!response.ok) throw fail(502, 'provider')
        return sendJson(res, 200, { connected: true })
      }

      if (body?.preview !== true) return sendJson(res, 200, await search(body, requestSignal, true))
      let streaming = false
      const publishPreview = (results, detail) => {
        if ((!results.length && !detail?.searchStage) || requestSignal?.aborted) return
        if (!streaming) res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' })
        streaming = true
        res.write(JSON.stringify({ preview: { results, ...(sourceOnly && { sourceOnly }), ...detail } }) + '\n')
      }
      try {
        const result = await search(body, requestSignal, true, publishPreview)
        return streaming ? res.end(JSON.stringify(result) + '\n') : sendJson(res, 200, result)
      } catch (err) {
        if (!streaming) throw err
        return res.end(JSON.stringify({ error: err.code || 'provider' }) + '\n')
      }
    } catch (err) {
      return sendJson(res, err.status || 502, { error: err.status ? err.code : 'provider', ...(err.need && { provider: err.provider, need: err.need }) })
    }
  }
  async function listProviders() {
    const config = await store.get()
    return config.providers.filter((entry) => entry.enabled && geocodes(entry) && !publicPlaceEndpoint(entry.url)).map((entry) => ({
      source: 'place:' + entry.id,
      name: entry.name || entry.id,
      type: entry.type,
      ...placeCapabilities(entry),
      ready: !entryNeedsKey(entry) || Boolean(keyOf(entry)),
    }))
  }

  return { handle: places, search, listProviders }
}

export function createPlaceHandler(options) {
  return createPlaceService(options).handle
}
