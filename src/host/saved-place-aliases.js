import { readFile } from 'node:fs/promises'
import { writeJsonAtomic } from './fs-util.js'

const key = text => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '')
const text = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : ''
const coordinate = (value, max) => Number.isFinite(value) && Math.abs(value) <= max
const samePoint = (a, b) => Math.abs(a.lon - b.lon) < 1e-6 && Math.abs(a.lat - b.lat) < 1e-6

function storedPlace(place) {
  const name = text(place?.place_name ?? place?.name, 300)
  if (!name || place.region || !coordinate(place.lon, 180) || !coordinate(place.lat, 90) || place.coordinate_system !== 'WGS84') return null
  const { lon, lat } = place
  const box = place.bbox
  const [west, south, east, north] = Array.isArray(box) ? box : (place.bounds ?? [box?.west, box?.south, box?.east, box?.north])
  const area = coordinate(west, 180) && coordinate(east, 180) && coordinate(south, 90) && coordinate(north, 90) && west < east && south < north
  const source = text(place.source?.id, 40) && {
    id: text(place.source.id, 40), type: text(place.source.type, 40), name: text(place.source.name, 120),
  }
  return {
    name, place_name: name, lon, lat, detail: text(place.detail, 400), coordinates: [lon, lat], coordinate_system: 'WGS84',
    ...(area && { bbox: { west, south, east, north } }), bounds: area ? [west, south, east, north] : [lon, lat, lon, lat],
    bbox_kind: area ? 'provider_extent' : 'point_extent',
    ...(source && { source }), approximate_transform: place.approximate_transform === true,
  }
}

async function read(file) {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'))
    if (data.version !== 1 || !Array.isArray(data.entries)) throw new Error('Invalid local place aliases')
    return data.entries.flatMap(({ alias, place }) => {
      const valid = storedPlace(place)
      return typeof alias === 'string' && valid ? [{ alias, place: valid }] : []
    })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export async function findSavedAliases(file, query, limit) {
  const target = key(query)
  const entries = await read(file).catch(() => [])
  return entries.filter(entry => key(entry.alias) === target).slice(0, limit)
    .map(({ alias, place }) => ({ ...place, saved_alias: alias, match_kind: 'alias' }))
}

export async function updateSavedAlias(file, alias, place, remove) {
  const location = storedPlace(place)
  const name = typeof alias === 'string' && alias.trim().length <= 80 ? alias.trim() : ''
  if (!key(name) || !location) return false
  const entries = await read(file)
  const next = entries.filter(entry => key(entry.alias) !== key(name) || !samePoint(entry.place, location))
  if (!remove) {
    if (next.length >= 500) throw Object.assign(new Error('aliasLimit'), { status: 409, code: 'aliasLimit' })
    next.unshift({ alias: name, place: location })
  }
  await writeJsonAtomic(file, { version: 1, entries: next }, { mode: 0o600 })
  return true
}
