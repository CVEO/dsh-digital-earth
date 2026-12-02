import gcoord from 'gcoord'
import { HTTP_TEMPLATE } from '../shared/provider-presets.js'

const pathPattern = /^(?:[\w-]+(?:\.[\w-]+)*)?$/
const fields = ['results', 'name', 'longitude', 'latitude', 'detail', 'bbox']
const variables = new Set(['query', 'limit', 'language', 'key'])
const invalid = () => { throw Object.assign(new Error('input'), { code: 'input', status: 400 }) }

export function normalizeTemplate(value = HTTP_TEMPLATE) {
  if (!value || typeof value !== 'object' || !value.params || Array.isArray(value.params) || typeof value.params !== 'object') invalid()
  const params = Object.entries(value.params)
  if (params.length > 32) invalid()
  for (const [key, text] of params) {
    if (!/^[\w.-]{1,80}$/.test(key) || typeof text !== 'string' || text.length > 500) invalid()
    if (/^(key|tk|token|access_token|api_?key)$/i.test(key) && text !== '{key}') invalid()
    if (text.replace(/\{(\w+)\}/g, (_, name) => variables.has(name) ? '' : '{').match(/[{}]/)) invalid()
  }
  if (!params.some(([, text]) => text.includes('{query}'))) invalid()
  const method = value.method ?? 'GET'
  const encoding = value.encoding ?? 'json'
  const crs = value.crs ?? 'WGS84'
  const bboxOrder = value.bboxOrder ?? 'wsen'
  if (!['GET', 'POST'].includes(method) || !['json', 'form'].includes(encoding)) invalid()
  if (!['WGS84', 'GCJ02', 'BD09', 'EPSG3857'].includes(crs)) invalid()
  if (typeof bboxOrder !== 'string' || [...bboxOrder].sort().join('') !== 'ensw') invalid()
  const out = { params: Object.fromEntries(params), method, crs, ...(method === 'POST' && { encoding }), ...(value.bbox && { bboxOrder }) }
  for (const field of fields) {
    if (['detail', 'bbox'].includes(field) && !value[field]) continue
    const path = value[field]
    if (typeof path !== 'string' || path.length > 200 || !pathPattern.test(path) || (!path && field !== 'results')) invalid()
    out[field] = path
  }
  return out
}

const read = (root, path) => path ? path.split('.').reduce((item, field) =>
  item != null && Object.hasOwn(item, field) ? item[field] : undefined, root) : root

export function renderParams(params, values) {
  const query = new URLSearchParams()
  for (const [param, text] of Object.entries(params)) {
    if (text.includes('{key}') && !values.key) throw Object.assign(new Error('key'), { code: 'key', status: 409 })
    query.set(param, text.replace(/\{(\w+)\}/g, (_, name) => values[name]))
  }
  return query
}

export function toWgs84(x, y, crs) {
  const [lon, lat] = [x, y].map(n => typeof n === 'number' || typeof n === 'string' && n.trim() ? Number(n) : NaN)
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  if (crs === 'EPSG3857') {
    if (Math.abs(lon) > 20037508.35 || Math.abs(lat) > 20037508.35) return null
  } else if (Math.abs(lon) > 180 || Math.abs(lat) > 90) return null
  const point = crs === 'WGS84' ? [lon, lat] : gcoord.transform([lon, lat], gcoord[crs], gcoord.WGS84)
  return point.every(Number.isFinite) ? point : null
}

function templateBounds(raw, order, crs) {
  if (!Array.isArray(raw) || raw.length !== 4) return null
  const axis = Object.fromEntries([...order].map((key, i) => [key, raw[i]]))
  if (!(Number(axis.e) > Number(axis.w) && Number(axis.n) > Number(axis.s))) return null
  const corners = [axis.w, axis.e].flatMap(x => [axis.s, axis.n].map(y => toWgs84(x, y, crs)))
  if (corners.some(point => !point)) return null
  const xs = corners.map(point => point[0])
  const ys = corners.map(point => point[1])
  return { west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) }
}

export function templateResults(template, limit) {
  return data => {
    const items = read(data, template.results)
    if (!Array.isArray(items)) throw Object.assign(new Error('provider'), { code: 'provider', status: 502 })
    const rows = []
    for (const item of items) {
      const name = read(item, template.name)
      const point = toWgs84(read(item, template.longitude), read(item, template.latitude), template.crs)
      if (typeof name !== 'string' || !name.trim() || !point) continue
      const detail = template.detail && read(item, template.detail)
      const bbox = template.bbox && templateBounds(read(item, template.bbox), template.bboxOrder, template.crs)
      rows.push({ name: name.trim().slice(0, 400), detail: typeof detail === 'string' ? detail.slice(0, 400) : '',
        lon: point[0], lat: point[1], ...(bbox && { bbox }) })
      if (rows.length === limit) break
    }
    return rows
  }
}
