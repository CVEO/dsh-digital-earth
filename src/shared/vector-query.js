import { geometryIntersectsBox } from './vector-bbox.js'

const coordinateTypes = new Set(['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'])
const nameFields = ['name', 'Name', 'NAME', 'title', 'label', '名称']

export function vectorFeatures(data) {
  if (data?.type === 'FeatureCollection' && Array.isArray(data.features)) return data.features
  if (data?.type === 'Feature') return [data]
  if (data?.type === 'GeometryCollection' || coordinateTypes.has(data?.type)) {
    return [{ type: 'Feature', geometry: data, properties: {} }]
  }
  return null
}

function idValue(feature) {
  const id = feature?.properties?.feature_id ?? feature?.id
  return typeof id === 'string' && id.length > 0 && id.length <= 120 ? id
    : typeof id === 'number' && Number.isFinite(id) ? id : null
}

export function vectorFeatureIds(features, rowVersion) {
  const counts = new Map()
  for (const feature of features) {
    const id = idValue(feature)
    if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const rowPrefix = rowVersion ? 'row:' + rowVersion + ':' : 'row:'
  return features.map((feature, index) => {
    const id = idValue(feature)
    return id !== null && counts.get(id) === 1 ? 'id:' + JSON.stringify(id) : rowPrefix + (index + 1)
  })
}

function geometryBounds(geometry) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity
  const stack = [geometry]
  while (stack.length) {
    const item = stack.pop()
    if (Array.isArray(item)) {
      if (typeof item[0] === 'number' && typeof item[1] === 'number') {
        const [lon, lat] = item
        if (!Number.isFinite(lon) || Math.abs(lon) > 180 || !Number.isFinite(lat) || Math.abs(lat) > 90) return null
        west = Math.min(west, lon)
        south = Math.min(south, lat)
        east = Math.max(east, lon)
        north = Math.max(north, lat)
      } else for (const child of item) stack.push(child)
    } else if (item?.type === 'GeometryCollection' && Array.isArray(item.geometries)) {
      for (const child of item.geometries) stack.push(child)
    } else if (coordinateTypes.has(item?.type)) {
      stack.push(item.coordinates)
    }
  }
  if (!Number.isFinite(west)) return null
  // Keep antimeridian-spanning features as conservative bbox candidates.
  if (east - west > 180) return [-180, south, 180, north]
  return [west, south, east, north]
}

function text(value, n) {
  return typeof value === 'string' ? value.slice(0, n) : undefined
}

function geometryOnly(geometry, depth = 0) {
  if (depth > 16) throw new Error('GeoJSON geometry depth limit')
  const type = geometry?.type
  if (type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
    return { type, geometries: geometry.geometries.map((child) => geometryOnly(child, depth + 1)) }
  }
  if (coordinateTypes.has(type) && Array.isArray(geometry.coordinates)) {
    return { type, coordinates: geometry.coordinates }
  }
  throw new Error('Invalid GeoJSON geometry')
}

export function queryVector(features, args, rowVersion) {
  const ids = vectorFeatureIds(features, rowVersion)
  const results = []
  let truncated = false
  let skipped = 0
  const offset = args.offset ?? 0
  const needle = args.name?.normalize('NFKC').toLowerCase()
  for (const [index, feature] of features.entries()) {
    if (feature?.type !== 'Feature') continue
    const id = ids[index]
    if (args.id && args.id !== id) continue
    const properties = feature.properties ?? {}
    const name = nameFields.map((field) => properties[field]).find((value) => typeof value === 'string')
    if (needle && !name?.normalize('NFKC').toLowerCase().includes(needle)) continue
    if (args.field && (!Object.hasOwn(properties, args.field) || properties[args.field] !== args.equals)) continue
    const bbox = geometryBounds(feature.geometry)
    if (args.bbox) {
      const [west, south, east, north] = args.bbox
      if (!bbox || bbox[0] > east || bbox[2] < west || bbox[1] > north || bbox[3] < south ||
          !geometryIntersectsBox(feature.geometry, args.bbox)) continue
    }
    if (skipped < offset) { skipped += 1; continue }
    if (results.length >= args.limit) { truncated = true; break }
    const row = { id, name: text(name, 96), bbox }
    if (bbox && bbox[2] - bbox[0] < 360) row.center = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2]
    if (args.field) row.attribute = text(properties[args.field], 128) ?? properties[args.field]
    if (args.geometry && feature.geometry) {
      try {
        const geometry = geometryOnly(feature.geometry)
        const bytes = new TextEncoder().encode(JSON.stringify(geometry)).length
        if (bytes <= 2000) row.geometry = geometry
        else row.geometry_omitted = 'byte_limit'
      } catch {
        row.geometry_omitted = 'invalid_or_complex'
      }
    }
    results.push(row)
  }
  return { results, truncated }
}
