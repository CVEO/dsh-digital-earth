import { canonical, globalPlaceIntent } from './global-place-search.js'
import { cityNameKey, fuzzyPlaceMatch, matchesPlaceLocality, samePlaceNumbers, splitPlaceLocality } from './place-fuzzy.js'

export function placeBounds(value) {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) return null
  const [west, south, east, north] = value
  return Math.abs(west) <= 180 && Math.abs(east) <= 180 && south >= -90 && north <= 90 && south < north && west !== east
    ? { west, south, east, north } : null
}

export function viewportFocus(value) {
  const box = placeBounds(value)
  if (!box) return null
  const width = ((box.east - box.west) + 360) % 360
  const height = box.north - box.south
  if (!width || Math.max(width, height) > 12) return null
  const lon = ((box.west + width / 2 + 180) % 360) - 180
  return { lon, lat: (box.south + box.north) / 2, radius: Math.max(2, 55 * Math.max(width, height)) }
}

export function distanceKm(row, other) {
  const lonDelta = ((row.lon - other.lon + 540) % 360) - 180
  const dLon = lonDelta * Math.cos((row.lat + other.lat) * Math.PI / 360)
  return 111 * Math.hypot(dLon, row.lat - other.lat)
}

const local = ({ lon, lat }) => lon >= 76 && lon <= 124 && lat >= 20 && lat <= 48
const inChina = code => ['CN', 'HK', 'MO', 'TW'].includes(code)
const admin = value => canonical(value ?? '').replace(/(?:city|[市省州])$/u, '')
const buildingName = value => value.replace(/(?<=\p{Nd})(?:大楼|大樓|大厦|大廈|tower|building)$/u, '')

export function regionalEvidence(row, hint) {
  if (!hint) return 0
  if (hint.countryCode && row.countryCode && row.countryCode !== hint.countryCode) return -38
  const names = [row.city, ...row.regionNames ?? [], ...String(row.regionLabel ?? '').split('·')].map(admin).filter(Boolean)
  const narrow = [admin(hint.city), admin(hint.region)].filter(Boolean)
  if (narrow.some(name => names.includes(name))) return 24
  if (hint.city && row.city && admin(hint.city) !== admin(row.city)) return -12
  return hint.countryCode && row.countryCode === hint.countryCode ? 10 : 0
}

const auxiliary = /停车场|出入口|入口|出口|[东西南北正]门|地铁站|公交站|售票处|便利店|酒店|餐厅|\b(?:parking|entrance|exit|station|gate|hotel|restaurant)\b/iu
const coreName = name => name.normalize('NFKC').replace(/\s*\([^()]*\)\s*$/u, '')
const siteStem = name => name.replace(/(?:(?:总部)?(?:办公(?:大楼|楼|区)|大楼|大厦|园区)|总部|corporateheadquarters|headquarters|officebuilding)$/iu, '')

export function rewrittenTerm(row, rewrite) {
  if (!rewrite?.canonicalQueries?.length) return undefined
  const hint = rewrite.regionHint
  const nativeCity = admin(row.city)
  const rawNames = [row.name, ...row.aliases ?? []]
  return rewrite.canonicalQueries.find(query => {
    const geo = globalPlaceIntent(query)
    const locality = splitPlaceLocality(query)
    const expected = geo?.country?.code ?? geo?.city?.code ?? hint?.countryCode
    const city = geo?.city?.city ?? hint?.city ?? locality.regions.find(part => /市$/u.test(part))
    const sameCity = city && matchesPlaceLocality(row, [city])
    const broadAmapCode = row.source?.type === 'amap' && row.countryCode === 'CN' && inChina(expected) && sameCity
    if (expected && row.countryCode && expected !== row.countryCode && !broadAmapCode ||
      city && row.city && admin(city) !== nativeCity && !sameCity || auxiliary.test(row.name) && !auxiliary.test(query)) return false
    if (locality.regions.length && !matchesPlaceLocality(row, locality.regions)) return false

    const stripCity = name => {
      const key = canonical(name)
      const prefix = nativeCity || (sameCity ? admin(city) : '')
      return prefix && key.startsWith(prefix) && key.length > prefix.length + 1 ? key.slice(prefix.length) : key
    }
    const name = stripCity(sameCity ? geo?.term ?? locality.name : query)
    const nameKeys = rawNames.map(stripCity)
    if (nameKeys.includes(name) || row.placeType === 'city' && nameKeys.some(part => cityNameKey(part) === cityNameKey(name)) ||
      /\p{Nd}/u.test(name) && nameKeys.some(part => buildingName(part) === buildingName(name))) return true
    // Provider status suffixes do not change the identity of the mapped place.
    if (rawNames.some(raw => stripCity(coreName(raw)) === stripCity(coreName(locality.regions.length ? locality.name : query)) && samePlaceNumbers(query, raw))) return true
    if (!sameCity) return false
    const term = stripCity(coreName(geo?.term ?? locality.name))
    const min = /\p{Script=Han}/u.test(term) ? 4 : 7
    return rawNames.some(raw => {
      // A floor, terminal or numbered building must retain its identifier.
      if (!samePlaceNumbers(query, raw)) return false
      const core = stripCity(coreName(raw))
      const a = siteStem(term), b = siteStem(core)
      const shared = Math.min(a.length, b.length)
      return term === core || Math.min(term.length, core.length) >= min && fuzzyPlaceMatch(term, core) >= 0.8 ||
        shared >= min && (a.includes(b) || b.includes(a)) && shared / Math.max(a.length, b.length) >= 0.8
    })
  })
}

export const rewrittenName = (row, rewrite) => Boolean(rewrittenTerm(row, rewrite))

export async function retrieveRoutedPlaces(body, { rewrite, providers, viewport, primary, lookup, globalLookup, signal }) {
  const outcome = await rewrite
  const result = { status: outcome?.status, rewrite: outcome?.rewrite, rows: [], globalRows: [] }
  if (signal.aborted) return result
  const explicit = globalPlaceIntent(body.query)
  const country = explicit?.country?.code ?? explicit?.city?.code ?? result.rewrite?.regionHint?.countryCode
  if (!country && !viewport && !result.rewrite) return result
  const domestic = country ? inChina(country) : viewport ? local(viewport) : null
  const preference = domestic === true ? ['amap', 'tianditu'] : domestic === false ? ['photon', 'nominatim'] : []
  const eligible = preference.flatMap(type => providers.find(provider => provider.type === type) ?? []).slice(0, 2)
  if (!eligible.length && result.rewrite) eligible.push(...providers.filter(provider => provider.id === primary || provider.type === 'photon').slice(0, 2))
  const queries = result.rewrite?.canonicalQueries ?? []
  const original = canonical(body.query)
  const jobs = eligible.flatMap(({ id, type }) => {
    const ordered = [...queries].sort((a, b) => Number(/\p{Script=Han}/u.test(b) === (type === 'amap' || type === 'tianditu')) -
      Number(/\p{Script=Han}/u.test(a) === (type === 'amap' || type === 'tianditu')))
    const selected = ordered.filter(query => canonical(query) !== original).slice(0, 2)
    if (id !== primary && selected.length < 2) selected.push(body.query)
    return selected.map(query => ({ query, provider: id }))
  })
  const globalTerms = queries.filter(query => canonical(query) !== original).map(globalPlaceIntent).filter(Boolean).slice(0, 2)
    .map(intent => ({ ...intent, country: explicit?.country ?? intent.country, city: explicit?.city ?? intent.city }))
  const [maps, global] = await Promise.all([
    Promise.allSettled(jobs.map(job => lookup({ ...job, language: body.language, pageSize: 6, enhanced: true }, signal))),
    Promise.allSettled(globalTerms.map(term => globalLookup(term, signal))),
  ])
  result.rows = maps.flatMap(value => value.value?.results ?? [])
  result.globalRows = global.flatMap(value => value.value ?? [])
  return result
}
