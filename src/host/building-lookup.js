import { fetchConnection } from './provider-store.js'

const USER_AGENT = 'DSH-Digital-Earth (+https://github.com/CVEO/dsh-digital-earth)'
const OSM_MAP_URL = 'https://api.openstreetmap.org/api/0.6/map.json'
const GRID_DEG = 0.0016
const KX_METERS = 111320
const KY_METERS = 110540
const MAX_TILES = 128

const text = (v) => (typeof v === 'string' ? v.trim().slice(0, 160) : '')

function pointInRing(lon, lat, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}

function edgeDistanceMeters(lon, lat, ring) {
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180))
  const kx = KX_METERS * cosLat
  let minD = Infinity
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [ax, ay] = ring[i]
    const [bx, by] = ring[i + 1]
    const dx = (bx - ax) * kx
    const dy = (by - ay) * KY_METERS
    const px = (lon - ax) * kx
    const py = (lat - ay) * KY_METERS
    const len2 = dx * dx + dy * dy
    const t = len2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0
    minD = Math.min(minD, Math.hypot(px - t * dx, py - t * dy))
  }
  return minD
}

function ringAreaMeters2(ring, refLat) {
  const cosLat = Math.max(0.1, Math.cos((refLat * Math.PI) / 180))
  const kx = KX_METERS * cosLat
  let area = 0
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[i + 1]
    area += x1 * kx * (y2 * KY_METERS) - x2 * kx * (y1 * KY_METERS)
  }
  return Math.abs(area) / 2
}

/** Extract closed building polygons with tags from an OSM /api/0.6/map.json payload. */
export function parseOsmMapBuildings(data) {
  const elements = Array.isArray(data?.elements) ? data.elements : []
  const nodes = new Map()
  for (const el of elements) {
    if (el?.type === 'node' && Number.isFinite(el.lon) && Number.isFinite(el.lat)) {
      nodes.set(el.id, [el.lon, el.lat])
    }
  }
  const buildings = []
  for (const el of elements) {
    if (el?.type !== 'way' || !el.tags?.building || !Array.isArray(el.nodes) || el.nodes.length < 4) continue
    if (el.nodes[0] !== el.nodes[el.nodes.length - 1]) continue
    const ring = el.nodes.map(id => nodes.get(id))
    if (ring.some(node => !node)) continue
    const tags = el.tags
    const name =
      text(tags['name:zh']) ||
      text(tags['name:zh-Hans']) ||
      text(tags['name:zh-Hant']) ||
      text(tags.name) ||
      text(tags['addr:housename']) ||
      ''
    const levelsNum = Number(tags['building:levels'])
    const levels = Number.isFinite(levelsNum) && levelsNum > 0 ? Math.round(levelsNum) : null
    const street = [text(tags['addr:street']), text(tags['addr:housenumber'])].filter(Boolean).join(' ')
    const areaM2 = ringAreaMeters2(ring, ring[0][1])
    if (areaM2 < 9) continue
    buildings.push({ id: el.id, name, levels, address: street, ring, areaM2 })
  }
  return buildings
}

/** Pick the single best matching building polygon at `(lon, lat)`. */
export function matchBuildingAt(buildings, lon, lat, heightM = null) {
  if (!Array.isArray(buildings) || buildings.length === 0) return null
  const scored = []
  for (const b of buildings) {
    const inside = pointInRing(lon, lat, b.ring)
    const edgeM = edgeDistanceMeters(lon, lat, b.ring)
    if (!inside && edgeM > 14) continue
    let score = inside ? 1000 : 500 - edgeM * 25
    if (b.name) score += 80
    if (typeof heightM === 'number' && heightM >= 4 && b.levels) {
      const estM = b.levels * 3.2
      const ratio = Math.min(heightM, estM) / Math.max(heightM, estM)
      score += ratio * 220
    } else if (b.levels) {
      score += Math.min(b.levels, 40) * 3
    }
    score -= Math.min(edgeM, 15) * 2
    scored.push({ building: b, score, inside, edgeM })
  }
  scored.sort((a, b) => b.score - a.score)
  const hit = scored[0]
  return hit ? { ...hit.building, relation: hit.inside ? 'contains' : 'nearby', distanceM: hit.inside ? 0 : Math.round(hit.edgeM) } : null
}

export function createBuildingLookup({ fetchImpl = fetch, now = Date.now } = {}) {
  const tileCache = new Map()
  const inflight = new Map()

  async function loadTile(lon, lat, proxyEntry, signal) {
    const gx = Math.floor(lon / GRID_DEG)
    const gy = Math.floor(lat / GRID_DEG)
    const key = `${gx}:${gy}`
    const cached = tileCache.get(key)
    if (cached && cached.expires > now()) return cached.buildings
    if (inflight.has(key)) return inflight.get(key)

    const west = (gx * GRID_DEG - 0.0002).toFixed(5)
    const south = (gy * GRID_DEG - 0.0002).toFixed(5)
    const east = ((gx + 1) * GRID_DEG + 0.0002).toFixed(5)
    const north = ((gy + 1) * GRID_DEG + 0.0002).toFixed(5)
    const url = new URL(`${OSM_MAP_URL}?bbox=${west},${south},${east},${north}`)

    const promise = (async () => {
      try {
        const res = await fetchConnection(
          proxyEntry || { proxy: 'system' },
          url,
          { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, redirect: 'error', signal: signal || AbortSignal.timeout(8000) },
          fetchImpl,
        )
        if (!res.ok) return []
        const data = await res.json().catch(() => null)
        const buildings = parseOsmMapBuildings(data)
        tileCache.set(key, { buildings, expires: now() + 86400000 })
        if (tileCache.size > MAX_TILES) tileCache.delete(tileCache.keys().next().value)
        return buildings
      } catch {
        return []
      } finally {
        inflight.delete(key)
      }
    })()

    inflight.set(key, promise)
    return promise
  }

  async function lookup({ lon, lat, heightM, proxyEntry, signal } = {}) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
    const buildings = await loadTile(lon, lat, proxyEntry, signal)
    return matchBuildingAt(buildings, lon, lat, heightM)
  }

  return { lookup, clearCache: () => tileCache.clear() }
}
