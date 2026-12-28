import gcoord from 'gcoord'
import { toWgs84 } from './provider-template.js'
import { providerAliases } from './place-aliases.js'

const invalid = () => Object.assign(new Error('input'), { status: 400, code: 'input' })

function gcjPoint(point) {
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)
      || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) throw invalid()
  return gcoord.transform(point.slice(), gcoord.WGS84, gcoord.GCJ02).map(n => n.toFixed(6)).join(',')
}

const text = value => typeof value === 'string' ? value.trim().slice(0, 400) : ''
const poiIdPattern = /^[a-z0-9_-]{1,64}$/i
const array = value => Array.isArray(value) ? value : []
const municipalityCodes = new Set(['110000', '120000', '310000', '500000'])

function amapDistrictRow(area) {
  const row = amapRow({ name: area.name, adcode: area.adcode, location: area.center, type: area.level, level: area.level }, true)
  if (!row) return null
  const city = area.level === 'city' || municipalityCodes.has(row.adcode) || area.level === 'district' && row.name.endsWith('市')
  return { ...row, placeType: city ? 'city' : 'locality' }
}

function amapRow(poi, allowMissingPoint = false, countryCode) {
  const name = text(poi?.name)
  const parts = text(poi?.location).split(',')
  const point = parts.length === 2 ? toWgs84(...parts, countryCode ? 'WGS84' : 'GCJ02') : null
  if (!name || (!point && !allowMissingPoint)) return null
  const address = text(poi.address)
  const district = text(poi.district) || text(poi.adname)
  const detail = [...new Set([poi.pname, poi.cityname, district, address].map(text).filter(Boolean))].join(' · ')
  const city = text(poi.cityname)
  const regionLabel = [...new Set([text(poi.pname), city, district].filter(Boolean))].join(' · ')
  const aliases = providerAliases(poi.alias, poi.short_name, poi.business?.alias)
  const category = text(poi.type)
  const tel = text(poi.business?.tel || poi.tel)
  const businessArea = text(poi.business?.business_area || poi.business_area)
  const openHours = text(poi.business?.opentime_today || poi.business?.opentime_week)
  const tags = text(poi.business?.tag || poi.business?.keytag || poi.business?.rectag)
  const placeType = /(?:^|;\s*)(?:城市级地名|city)(?:;|$)/iu.test(category) ? 'city'
    : /(?:^|;\s*)(?:(?:区县|乡镇|村庄)级地名|town|village|county|district)(?:;|$)/iu.test(category) ? 'locality' : undefined
  return {
    name, detail, ...(countryCode ? { countryCode } : /^\d{6}$/.test(text(poi.adcode)) && { countryCode: 'CN' }),
    ...(city && { city }), ...(regionLabel && { regionLabel }), ...(aliases.length && { aliases }),
    ...(point && { lon: point[0], lat: point[1] }),
    ...(poiIdPattern.test(text(poi.id)) && { poiId: poi.id }),
    ...(address && { address }), ...(district && { district }),
    ...(/^\d{6}$/.test(text(poi.adcode)) && { adcode: poi.adcode }),
    ...(category && { typeLabel: category }), ...(placeType && { placeType }),
    ...(text(poi.level) && { level: text(poi.level) }),
    ...(tel && { tel }), ...(businessArea && { businessArea }),
    ...(openHours && { openHours }), ...(tags && { tags }),
  }
}

export function checkAmapStatus(data) {
  if (String(data?.status) !== '1') {
    const info = text(data?.info)
    const rate = String(data?.infocode) === '10045' || /LIMIT|QUOTA|QPS/i.test(info)
    const denied = /KEY|SIGNATURE|USER|PRIVILEGE|PERMISSION/i.test(info)
    const [status, code] = rate ? [429, 'rate'] : denied ? [403, 'denied'] : [502, 'provider']
    throw Object.assign(new Error(code), { status, code })
  }
}

export function amapResults(data, pageSize = 8, countryCode) {
  checkAmapStatus(data)
  return array(data.pois).map(poi => amapRow(poi, false, countryCode)).filter(Boolean).slice(0, pageSize)
}

export function inAmapRegion(adcode, region) {
  if (!region || region === '100000') return true
  const prefix = region.endsWith('0000') ? region.slice(0, 2) : region.endsWith('00') ? region.slice(0, 4) : region
  return Boolean(adcode?.startsWith(prefix))
}

const paths = {
  around: 'v5/place/around', polygon: 'v5/place/polygon', tips: 'v3/assistant/inputtips',
  district: 'v3/config/district', address: 'v3/geocode/geo', poi: 'v5/place/detail',
}

// The configured origin and prefix also support user-owned reverse proxies.
export function scopedAmapRequest(entry, query, scope, key, limit, parsePois = amapResults, { page = 1, region } = {}) {
  if (entry.type !== 'amap' || entry.template) throw invalid()
  if (!key) throw Object.assign(new Error('key'), { status: 409, code: 'key' })
  const url = new URL(entry.url)
  const mode = scope?.mode
  if (!Object.hasOwn(paths, mode) || !/v[35]\/place\/text\/?$/.test(url.pathname)) throw invalid()
  url.pathname = url.pathname.replace(/v[35]\/place\/text\/?$/, paths[mode])
  url.search = new URLSearchParams({ key })
  if (mode === 'poi') {
    if (!poiIdPattern.test(text(scope.poiId))) throw invalid()
    url.searchParams.set('id', scope.poiId)
    url.searchParams.set('show_fields', 'business')
  } else if (mode === 'address') {
    url.searchParams.set('address', query)
    // County-level adcodes are not accepted by this geocoder's city field.
    if (region?.endsWith('00')) url.searchParams.set('city', region)
  } else if (query) {
    url.searchParams.set('keywords', query)
  }
  if (scope.types !== undefined) {
    if (!['around', 'polygon'].includes(mode) || typeof scope.types !== 'string' ||
        !/^\d{6}(?:\|\d{6}){0,9}$/u.test(scope.types)) throw invalid()
    url.searchParams.set('types', scope.types)
    if (mode === 'around') url.searchParams.set('sortrule', 'distance')
  }
  if (mode === 'tips' && region) {
    url.searchParams.set('city', region)
    url.searchParams.set('citylimit', 'true')
  }
  if (mode === 'around') {
    if (region) {
      url.searchParams.set('region', region)
      url.searchParams.set('city_limit', 'true')
    }
    const radius = scope.radius ?? 1000
    if (!Number.isInteger(radius) || radius < 1 || radius > 50000) throw invalid()
    url.searchParams.set('location', gcjPoint(scope.center))
    url.searchParams.set('radius', String(radius))
  }
  if (mode === 'polygon') {
    if (!Array.isArray(scope.ring) || scope.ring.length < 3 || scope.ring.length > 256) throw invalid()
    const points = scope.ring.map(gcjPoint)
    if (new Set(points).size < 3) throw invalid()
    if (points[0] !== points.at(-1)) points.push(points[0])
    url.searchParams.set('polygon', points.join('|'))
  }
  if (mode === 'district') url.searchParams.set('subdistrict', '0')
  if (mode === 'around' || mode === 'polygon') {
    url.searchParams.set('page_size', String(limit))
    url.searchParams.set('page_num', String(page))
  }
  function parse(data) {
    if (String(data?.status) !== '1') return parsePois(data, limit)
    if (mode === 'poi') return parsePois(data, limit).filter(row => row.poiId === scope.poiId)
    if (mode === 'tips') return array(data.tips).map(tip => amapRow(tip, true)).filter(Boolean).slice(0, limit)
    if (mode === 'district') return array(data.districts).map(amapDistrictRow).filter(Boolean).slice(0, limit)
    if (mode === 'address') return array(data.geocodes).map(g => amapRow({
      name: g.formatted_address, address: g.formatted_address, level: g.level, location: g.location,
      adcode: g.adcode, pname: g.province, cityname: g.city, adname: g.district,
    })).filter(Boolean).slice(0, limit)
    return parsePois(data, limit)
  }
  return { url, request: {}, parse }
}
