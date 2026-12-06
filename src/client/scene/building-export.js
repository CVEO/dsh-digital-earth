import { pointEvidence } from './selection.js'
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
    return `point-${lon.toFixed(5)}-${lat.toFixed(5)}.geojson`
  }
  return `point-${Date.now()}.geojson`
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
export function buildBuildingFeatureCollection({ card, place } = {}) {
  const lon = card?.point?.lon
  const lat = card?.point?.lat
  const evidence = pointEvidence(card, place)
  const ring = evidence.footprint_source === 'osm_containing_building' ? normalizeRing(place?.footprintRing) : ['ai','model_estimate'].includes(evidence.footprint_source) ? normalizeRing(card?.footprintRing) : null
  const roofHeight = evidence.surface_height_m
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
      coordinates: Number.isFinite(roofHeight) && evidence.height_reference === 'WGS84_ellipsoid'
        ? [Number(lon.toFixed(6)), Number(lat.toFixed(6)), roundMetric(roofHeight, 2)]
        : [Number(lon.toFixed(6)), Number(lat.toFixed(6))],
    }
  }
  if (!geometry) return null

  const attributes = attributeRecord(card)
  const properties = {
    ...evidence,
    ...(evidence.footprint_source === 'osm_containing_building' && {
      attribution: '© OpenStreetMap contributors', license_url: 'https://www.openstreetmap.org/copyright',
    }),
    kind: card?.identity?.kind ?? null,
    area_m2: areaM2, perimeter_m: perimeterM,
    ...(attributes ? { attributes } : {}),
  }

  return {
    filename: safeFileName(evidence.name, lon, lat),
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
export function buildBuildingAskSelection({ card, place } = {}) {
  const evidence = pointEvidence(card, place)
  const ring = evidence.footprint_source === 'osm_containing_building' ? normalizeRing(place?.footprintRing) : ['ai','model_estimate'].includes(evidence.footprint_source) ? normalizeRing(card?.footprintRing) : null
  return {
    kind: ring ? 'building' : 'point',
    created_at: card?.createdAt ?? card?.created_at ?? new Date().toISOString(),
    approximate: !ring, complete: Boolean(ring),
    lon: card?.point?.lon, lat: card?.point?.lat, height: evidence.surface_height_m,
    ...evidence, ring: ring ?? undefined,
    area_m2: ring ? Math.round(polygonAreaSquareMeters(ring)) : undefined,
    perimeter_m: ring ? Math.round(polygonPerimeterMeters(ring)) : undefined,
  }
}
