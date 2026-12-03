/**
 * scene/building-export.js — export a selected building as GeoJSON or build a
 * compact selection payload for the Agent composer (without coordinate spam).
 */
import { downloadText } from './download.js'
import { polygonAreaSquareMeters, polygonPerimeterMeters } from './screen-geodesy.js'

function normalizeRing(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return null
  const coords = []
  for (const point of ring) {
    if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue
    coords.push([Number(point[0].toFixed(6)), Number(point[1].toFixed(6))])
  }
  if (coords.length < 3) return null
  const first = coords[0]
  const last = coords[coords.length - 1]
  if (first[0] !== last[0] || first[1] !== last[1]) coords.push([first[0], first[1]])
  return coords.length >= 4 ? coords : null
}

function roundMetric(value, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function safeFileName(name, lon, lat) {
  const raw = String(name ?? '').trim()
  const clean = raw
    .replace(/[\\/:*?"<>|\r\n]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  if (clean) return `${clean}.geojson`
  if (Number.isFinite(lon) && Number.isFinite(lat)) {
    return `building-${lon.toFixed(5)}-${lat.toFixed(5)}.geojson`
  }
  return `building-${Date.now()}.geojson`
}

function attributeRecord(card) {
  const raw = Array.isArray(card?.identity?.properties) ? card.identity.properties : []
  if (raw.length === 0) return null
  const record = {}
  for (const entry of raw) {
    if (entry?.name) record[String(entry.name)] = entry.value ?? null
  }
  return Object.keys(record).length > 0 ? record : null
}

/**
 * Build a GeoJSON FeatureCollection for an identified building / scene point.
 */
export function buildBuildingFeatureCollection({ card, place, metrics } = {}) {
  const lon = card?.point?.lon
  const lat = card?.point?.lat
  const ring = normalizeRing(card?.footprintRing)
  const roofHeight = metrics?.roofHeightM ?? card?.roofHeightM ?? card?.point?.surface_height_m ?? null
  const heightM = metrics?.heightM ?? null
  const groundSource = metrics?.groundSource ?? null
  const groundHeight =
    Number.isFinite(metrics?.groundHeightM)
      ? roundMetric(metrics.groundHeightM, 1)
      : Number.isFinite(card?.groundHeightM)
        ? roundMetric(card.groundHeightM, 1)
        : Number.isFinite(roofHeight) && Number.isFinite(heightM)
          ? roundMetric(roofHeight - heightM, 1)
          : null

  let geometry = null
  let areaM2 = null
  let perimeterM = null
  if (ring) {
    geometry = { type: 'Polygon', coordinates: [ring] }
    areaM2 = roundMetric(polygonAreaSquareMeters(ring), 1)
    perimeterM = roundMetric(polygonPerimeterMeters(ring), 1)
  } else if (Number.isFinite(lon) && Number.isFinite(lat)) {
    geometry = {
      type: 'Point',
      coordinates: Number.isFinite(roofHeight)
        ? [Number(lon.toFixed(6)), Number(lat.toFixed(6)), roundMetric(roofHeight, 2)]
        : [Number(lon.toFixed(6)), Number(lat.toFixed(6))],
    }
  }
  if (!geometry) return null

  const name = card?.identity?.name || place?.name || null
  const attributes = attributeRecord(card)
  const properties = {
    name,
    kind: card?.identity?.kind ?? null,
    address: place?.address ?? null,
    district: place?.district ?? null,
    levels: place?.levels ?? null,
    height_m: roundMetric(heightM, 1),
    roof_height_m: roundMetric(roofHeight, 1),
    ground_height_m: groundHeight,
    ground_source: groundSource ?? null,
    area_m2: areaM2,
    perimeter_m: perimeterM,
    lon: Number.isFinite(lon) ? Number(lon.toFixed(6)) : null,
    lat: Number.isFinite(lat) ? Number(lat.toFixed(6)) : null,
    source_layer: card?.layer?.name ?? null,
    provider: place?.provider ?? null,
    footprint_source: ring ? 'matched_footprint' : 'point_fallback',
    ...(attributes ? { attributes } : {}),
  }

  return {
    filename: safeFileName(name, lon, lat),
    geojson: {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties, geometry }],
    },
  }
}

/**
 * Download the selected building as a GeoJSON file and notify via toast.
 */
export function downloadBuildingGeoJson({ card, place, metrics, t, showToast } = {}) {
  const built = buildBuildingFeatureCollection({ card, place, metrics })
  if (!built) {
    showToast?.(t?.('selection.noSurface') ?? 'No usable surface sample here.')
    return false
  }
  const written = downloadText(
    built.filename,
    JSON.stringify(built.geojson, null, 2),
    'application/geo+json',
  )
  if (!written) {
    showToast?.(t?.('selection.saveFailed', { message: 'download_unavailable' }) ?? 'Download unavailable')
    return false
  }
  showToast?.(t?.('selection.geojsonSaved', { name: built.filename }) ?? built.filename)
  return true
}

/**
 * Convert a building identification card + resolved place metadata into a
 * selection payload consumed by `askAgentService.askSelection`.
 */
export function buildBuildingAskSelection({ card, place, metrics } = {}) {
  const ring = normalizeRing(card?.footprintRing)
  const lon = card?.point?.lon
  const lat = card?.point?.lat
  const roofHeight = metrics?.roofHeightM ?? card?.roofHeightM ?? card?.point?.surface_height_m ?? null
  const heightM = metrics?.heightM ?? null
  const areaM2 = ring ? Math.round(polygonAreaSquareMeters(ring)) : undefined
  const perimeterM = ring ? Math.round(polygonPerimeterMeters(ring)) : undefined
  const name = card?.identity?.name || place?.name || undefined
  const address = place?.address || place?.district || undefined
  return {
    kind: 'building',
    created_at: card?.created_at ?? new Date().toISOString(),
    approximate: !ring,
    complete: Boolean(ring),
    lon: Number.isFinite(lon) ? lon : undefined,
    lat: Number.isFinite(lat) ? lat : undefined,
    name,
    address,
    levels: Number.isFinite(place?.levels) ? place.levels : undefined,
    building_height_m: Number.isFinite(heightM) ? heightM : undefined,
    surface_height_m: Number.isFinite(roofHeight) ? roofHeight : undefined,
    ring: ring ?? undefined,
    area_m2: areaM2,
    perimeter_m: perimeterM,
  }
}
