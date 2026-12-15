import { isMapKey, isSignature } from './source-url.js'

/** Protocol presets shared by the connection editor and host. */
export const PROVIDER_PRESETS = Object.freeze({
  tianditu: { params: { type: 'query', tk: '{key}' }, kinds: ['geocode', 'imagery', 'terrain'], needsKey: true, help: 'https://cloudcenter.tianditu.gov.cn/', url: 'https://api.tianditu.gov.cn/v2/search' },
  amap: { params: { keywords: '{query}', offset: '{limit}', page: '1', extensions: 'base', key: '{key}' }, kinds: ['geocode'], needsKey: true, help: 'https://console.amap.com/dev/key/app', url: 'https://restapi.amap.com/v3/place/text' },
  wikidata: { kinds: ['geocode'], proxy: 'system', url: 'https://www.wikidata.org/w/api.php' },
  photon: { params: { q: '{query}', limit: '{limit}' }, kinds: ['geocode'], osm: true, proxy: 'system', url: 'https://photon.komoot.io/api/' },
  nominatim: { params: { q: '{query}', format: 'jsonv2', limit: '{limit}', 'accept-language': '{language}' }, kinds: ['geocode'], osm: true, proxy: 'system', policy: 'https://operations.osmfoundation.org/policies/nominatim/', url: 'https://nominatim.openstreetmap.org/search' },
  ion: { kinds: ['imagery', 'terrain', 'tiles3d'], needsKey: true, url: 'https://api.cesium.com/', help: 'https://ion.cesium.com/tokens' },
  map: { kinds: ['imagery', 'terrain'], optionalKey: true, url: '' },
  http: { kinds: ['geocode'], optionalKey: true, url: '' },
})

export const BUILTIN_PROVIDERS = Object.freeze(['tianditu', 'amap', 'photon', 'nominatim', 'ion', 'wikidata'])
export const HTTP_TEMPLATE = Object.freeze({
  method: 'GET', crs: 'WGS84',
  params: { q: '{query}', limit: '{limit}' },
  results: 'features', name: 'properties.name', longitude: 'geometry.coordinates.0', latitude: 'geometry.coordinates.1',
})

/** Keep derived IDs stable across reloads, including long or Unicode source IDs. */
export function legacyMapConnectionId(kind, source) {
  const input = String(source?.id ?? '')
  if (!input) return ''
  let hash = 2166136261
  for (const char of input) hash = Math.imul(hash ^ char.codePointAt(0), 16777619)
  return `legacy-${kind.slice(0, 8)}-${input.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)}-${(hash >>> 0).toString(36)}`
}

/** Preserve tile template braces when replacing a credential in the URL. */
export function scrubLegacyKey(url) {
  if (typeof url !== 'string') return url
  const query = url.split('?')[1]
  if (query && [...new URLSearchParams(query).keys()].some(isSignature)) return url
  return url.replace(/([?&])([^#&=]+)=([^&#]*)/g, (match, separator, raw) => {
    let name
    try { name = decodeURIComponent(raw) } catch { return match }
    return isMapKey(name) ? `${separator}${raw}={key}` : match
  })
}

export function linkLegacyMapSources(legacy, connections) {
  const ids = new Set(connections.map(item => item.id))
  const catalog = { ...legacy }
  for (const kind of ['imagery', 'terrain', 'rasterOverlays']) {
    if (!Array.isArray(legacy[kind])) continue
    catalog[kind] = legacy[kind].map(source => {
      if (!source || source.connectionId !== undefined) return source
      const main = legacyMapConnectionId(kind, source)
      const frames = Array.isArray(source.frames) && source.frames.map((frame, index) => {
        if (!frame || typeof frame !== 'object') return frame
        const id = legacyMapConnectionId(kind, { id: `${source.id}:${index}` })
        return { ...frame, url: scrubLegacyKey(frame.url), ...(ids.has(id) && { connectionId: id }) }
      })
      const connectionId = ids.has(main) ? main : frames?.[0]?.connectionId
      return { ...source, url: scrubLegacyKey(source.url || frames?.[0]?.url),
        ...(connectionId && { connectionId }), ...(frames && { frames }) }
    })
  }
  return catalog
}
