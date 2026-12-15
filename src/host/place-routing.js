import { canonical, globalPlaceIntent } from './global-place-search.js'
import { splitPlaceLocality } from './place-fuzzy.js'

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

export function rewrittenName(row, rewrite) {
  if (!rewrite) return false
  const city = admin(rewrite.regionHint?.city)
  const nativeCity = admin(row.city)
  const context = canonical([row.address, row.detail, row.regionLabel].filter(Boolean).join(' '))
  const names = new Set([row.name, ...row.aliases ?? []].map(canonical))
  for (const name of [...names]) if (nativeCity && name.startsWith(nativeCity) && name.length > nativeCity.length + 1) names.add(name.slice(nativeCity.length))
  return rewrite.canonicalQueries.some(query => {
    const name = canonical(query)
    return names.has(name) || names.has(canonical(globalPlaceIntent(query)?.term ?? query)) || names.has(canonical(splitPlaceLocality(query).name)) ||
      city && name.startsWith(city) && names.has(name.slice(city.length)) ||
      /\p{Nd}/u.test(name) && [...names].some(part => buildingName(part) === buildingName(name)) ||
      [...names].some(part => part.length >= 3 && name.endsWith(part) && name.length > part.length + 1 &&
        context.includes(name.slice(0, -part.length)))
  })
}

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
