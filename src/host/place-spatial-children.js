import { canonical } from './global-place-search.js'
import { placeTerm } from './place-rewrite.js'
import { distanceKm, placeBounds } from './place-routing.js'

const point = row => Number.isFinite(row?.lon) && Number.isFinite(row?.lat) && Math.abs(row.lon) <= 180 && Math.abs(row.lat) <= 90
const inside = (row, box) => row.lon >= box.west && row.lon <= box.east && row.lat >= box.south && row.lat <= box.north

export async function spatialPlaceChildren(parent, { providers, lookup, language, signal }) {
  const name = placeTerm(parent?.name)
  if (!name || !point(parent)) return []
  const bounds = placeBounds(parent.bounds)
  const box = bounds && bounds.west < bounds.east && bounds.east - bounds.west <= 1 && bounds.north - bounds.south <= 1 ? bounds : null
  const hints = Array.isArray(parent.queries) ? [...new Set(parent.queries.slice(0, 4).map(placeTerm).filter(Boolean))] : []
  if (!box && !hints.length) return []
  const region = placeTerm(parent.city)
  const sources = providers.filter(provider => ['amap', 'photon'].includes(provider.type)).slice(0, 2)
  const ring = box && [[box.west, box.south], [box.east, box.south], [box.east, box.north], [box.west, box.north]]
  const queries = hints.length ? hints : [name]
  const jobs = sources.flatMap(source => queries.map(hint => ({
    hint, query: box || !region || canonical(hint).includes(canonical(region)) ? hint : `${region} ${hint}`,
    provider: source.id, language, pageSize: 8, enhanced: true,
    ...(box && (source.type === 'amap' ? { scope: { mode: 'polygon', ring } } : { within: parent.bounds })),
  })))
  const results = await Promise.allSettled(jobs.map(async ({ hint, ...request }) => {
    const response = await lookup(request, signal)
    return response.results.filter(row => {
      if (!point(row) || canonical(row.name) === canonical(name) || distanceKm(row, parent) < 0.015) return false
      const relevant = !hints.length || [row.name, ...row.aliases ?? []].some(value => canonical(value) === canonical(hint))
      if (!relevant) return false
      if (box) return inside(row, box)
      const address = canonical(row.address ?? row.detail ?? '')
      return distanceKm(row, parent) <= 10 && (address.includes(canonical(name)) || canonical(row.name).includes(canonical(name)))
    })
  }))
  const seen = new Set()
  return results.flatMap(result => result.value ?? []).filter(row => {
    const key = canonical(row.name)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 12).map(row => ({ ...row, query: row.name }))
}
