import gcoord from 'gcoord'
import { PROVIDER_PRESETS } from '../shared/provider-presets.js'
import { fetchConnection } from './provider-store.js'
import { createBuildingLookup } from './building-lookup.js'

const USER_AGENT = 'DSH-Digital-Earth (+https://github.com/CVEO/dsh-digital-earth)'
const fail = (status, code) => Object.assign(new Error(code), { status, code })
const text = (value) => {
  if (Array.isArray(value)) return text(value[0])
  return typeof value === 'string' ? value.trim().slice(0, 200) : ''
}
const inChinaRegion = (lon, lat) => lon >= 73 && lon <= 135 && lat >= 18 && lat <= 54

/** Parse Amap /v3/geocode/regeo response into a single best building/place match. */
export function parseAmapReverse(data) {
  if (!data || String(data.status) !== '1') {
    const info = String(data?.info ?? '')
    if (/KEY|SIGNATURE|USER/i.test(info)) throw fail(403, 'denied')
    if (/LIMIT|QUOTA|QPS/i.test(info)) throw fail(429, 'rate')
    throw fail(502, 'provider')
  }
  const regeo = data.regeocode ?? {}
  const comp = regeo.addressComponent ?? {}
  const aois = Array.isArray(regeo.aois)
    ? [...regeo.aois].filter((a) => text(a?.name)).sort((a, b) => Number(a.distance ?? 9999) - Number(b.distance ?? 9999))
    : []
  const pois = Array.isArray(regeo.pois)
    ? [...regeo.pois].filter((p) => text(p?.name)).sort((a, b) => Number(a.distance ?? 9999) - Number(b.distance ?? 9999))
    : []

  const hitAoi = aois[0] && Number(aois[0].distance ?? 9999) <= 60 ? aois[0] : null
  const hitPoi = pois[0] && Number(pois[0].distance ?? 9999) <= 120 ? pois[0] : null
  const buildingName = text(comp.building?.name)
  const fallbackArea = text(comp.township) || text(comp.district)
  const name = text(hitAoi?.name) || buildingName || text(hitPoi?.name) || fallbackArea || text(regeo.formatted_address)
  const distRaw = hitAoi ? Number(hitAoi.distance) : (!buildingName && hitPoi ? Number(hitPoi.distance) : null)
  const distanceM = Number.isFinite(distRaw) ? Math.max(0, Math.round(distRaw)) : null

  const district = [text(comp.city) || text(comp.province), text(comp.district), text(comp.township)]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(' · ')
  const street = [text(comp.streetNumber?.street), text(comp.streetNumber?.number)].filter(Boolean).join('')
  const formatted = text(regeo.formatted_address)
  const address = street && district ? `${district} · ${street}` : formatted || district
  if (!name) return null
  return { name, address, district, distanceM }
}

/** Parse Nominatim /reverse?format=jsonv2 response into a single best building/place match. */
export function parseNominatimReverse(data) {
  if (!data || data.error) return null
  const addr = data.address ?? {}
  const roadLine = [text(addr.road), text(addr.house_number)].filter(Boolean).join(' ')
  const name =
    text(data.name) ||
    text(addr.building) ||
    text(addr.amenity) ||
    text(addr.office) ||
    text(addr.shop) ||
    text(addr.tourism) ||
    roadLine ||
    text(String(data.display_name || '').split(',')[0])
  if (!name) return null

  const districtParts = [text(addr.suburb || addr.neighbourhood || addr.quarter), text(addr.city_district || addr.district), text(addr.city || addr.town || addr.state)]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
  const district = districtParts.join(' · ')
  const addressParts = [roadLine, ...districtParts].filter(Boolean).filter((v) => v !== name)
  const address = addressParts.slice(0, 3).join(' · ') || district
  return { name, address, district, distanceM: null }
}

export function createReverseGeocoder({ store, keyOf, fetchImpl, rateLimitNominatim, now = Date.now }) {
  const cache = new Map()
  const buildingLookup = createBuildingLookup({ fetchImpl, now })

  function pickCandidates(config, lon, lat, preferredId) {
    const enabled = (config?.providers ?? []).filter((entry) => {
      if (!entry?.enabled || !['amap', 'nominatim'].includes(entry.type)) return false
      return !PROVIDER_PRESETS[entry.type]?.needsKey || Boolean(keyOf(entry))
    })
    if (preferredId) {
      const explicit = enabled.find((entry) => entry.id === preferredId)
      if (explicit) return [explicit, ...enabled.filter((entry) => entry.id !== explicit.id)]
    }
    const preferAmap = inChinaRegion(lon, lat)
    const primaryType = preferAmap ? 'amap' : 'nominatim'
    return [...enabled].sort((a, b) => (a.type === primaryType ? 0 : 1) - (b.type === primaryType ? 0 : 1))
  }

  async function lookup(body, requestSignal, revisionGetter) {
    const lon = Number(body?.lon)
    const lat = Number(body?.lat)
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
      throw fail(400, 'input')
    }
    const language = body?.language === 'zh' ? 'zh' : 'en'
    const heightM = typeof body?.heightM === 'number' && Number.isFinite(body.heightM) ? body.heightM : null
    const config = await store.get()
    const preferredId = typeof body?.provider === 'string' && body.provider.trim() ? body.provider.trim() : ''
    const candidates = pickCandidates(config, lon, lat, preferredId)
    const osmProvider = (config?.providers ?? []).find((entry) => entry?.enabled && entry.type === 'nominatim') ?? null
    const buildingTask = osmProvider
      ? buildingLookup.lookup({
          lon,
          lat,
          heightM,
          proxyEntry: osmProvider,
          signal: requestSignal ? AbortSignal.any([requestSignal, AbortSignal.timeout(7000)]) : AbortSignal.timeout(7000),
        })
      : Promise.resolve(null)

    let revPlace = null
    let lastErr = null
    for (const entry of candidates) {
      const cacheKey = `${entry.id}:${lon.toFixed(4)}:${lat.toFixed(4)}:${language}`
      const hit = cache.get(cacheKey)
      if (hit && hit.expires > now()) {
        if (hit.place) { revPlace = hit.place; break }
        continue
      }

      let target
      if (entry.type === 'amap') {
        const [gcjLon, gcjLat] = gcoord.transform([lon, lat], gcoord.WGS84, gcoord.GCJ02)
        if (!Number.isFinite(gcjLon) || !Number.isFinite(gcjLat)) throw fail(400, 'input')
        target = new URL('/v3/geocode/regeo', entry.url)
        target.searchParams.set('location', `${gcjLon.toFixed(6)},${gcjLat.toFixed(6)}`)
        target.searchParams.set('radius', '80')
        target.searchParams.set('extensions', 'all')
        target.searchParams.set('key', keyOf(entry))
      } else {
        target = new URL('/reverse', entry.url)
        target.searchParams.set('format', 'jsonv2')
        target.searchParams.set('lat', lat.toFixed(6))
        target.searchParams.set('lon', lon.toFixed(6))
        target.searchParams.set('zoom', '18')
        target.searchParams.set('addressdetails', '1')
        target.searchParams.set('accept-language', language)
        try { await rateLimitNominatim(target) } catch (err) { lastErr = err; continue }
      }

      try {
        const startedRev = revisionGetter()
        const timeout = AbortSignal.timeout(8000)
        const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout
        const response = await fetchConnection(
          entry,
          target,
          { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, redirect: 'error', signal },
          fetchImpl,
        )
        if (response.status === 429) throw fail(429, 'rate')
        if (PROVIDER_PRESETS[entry.type].needsKey && [401, 403].includes(response.status)) throw fail(403, 'denied')
        if (!response.ok) throw fail(502, 'provider')
        const data = await response.json()
        const parsed = entry.type === 'amap' ? parseAmapReverse(data) : parseNominatimReverse(data)
        const place = parsed ? { ...parsed, provider: entry.id, providerType: entry.type } : null
        if (startedRev === revisionGetter()) {
          cache.set(cacheKey, { place, expires: now() + 86400000 })
          if (cache.size > 256) cache.delete(cache.keys().next().value)
        }
        if (place) { revPlace = place; break }
      } catch (err) {
        if (requestSignal?.aborted) throw err
        lastErr = err
      }
    }

    const building = await buildingTask.catch(() => null)
    if (building) {
      const merged = {
        name: building.name || revPlace?.name || '',
        address: revPlace?.address || building.address || revPlace?.district || '',
        district: revPlace?.district || '',
        distanceM: building.name ? 0 : revPlace?.distanceM ?? null,
        provider: revPlace?.provider || osmProvider?.id || 'nominatim',
        providerType: revPlace?.providerType || 'nominatim',
        levels: building.levels,
        footprintRing: building.ring,
      }
      if (merged.name || merged.footprintRing) return { place: merged }
    }
    if (revPlace) return { place: revPlace }
    if (lastErr && candidates.length === 0) throw lastErr
    if (lastErr && !building) throw lastErr
    return { place: null }
  }

  return { lookup, clearCache: () => { cache.clear(); buildingLookup.clearCache() } }
}
