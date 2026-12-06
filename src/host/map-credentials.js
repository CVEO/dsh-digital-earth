import { createHash, randomUUID } from 'node:crypto'
import { isMapKey, isSignature, SIGNED_REFERENCE } from '../shared/source-url.js'
import { scrubLegacyKey } from '../shared/provider-presets.js'

/** Move pasted API keys into the existing connection store within the same atomic write. */
export function protectCatalogUrls(config) {
  let changed = false
  const entries = config.providers
  function protect(row, title, subdomains) {
    if (!row?.url?.includes('?')) return
    let url
    try { url = new URL(row.url.replace('{s}', subdomains?.[0] || '0')) } catch { return }
    const params = [...url.searchParams]
    if (params.some(([name]) => isSignature(name))) return // signature includes the original query
    const keys = params.filter(([name, value]) => isMapKey(name) && value && value !== '{key}')
    if (!keys.length) return
    const key = keys[0][1]
    if (!/^[!-~]{1,4096}$/.test(key) || keys.some(([, value]) => key !== value)) {
      throw Object.assign(new Error('Use a connection with a single API key for this source.'), { status: 400 })
    }
    const origin = url.origin + '/'
    let connection = entries.find(entry => entry.type === 'map' && entry.enabled && entry.url === origin && entry.key === key)
    if (!connection) {
      if (entries.length >= 2048) throw Object.assign(new Error('Provider limit reached.'), { status: 400 })
      connection = { id: 'map-' + randomUUID(), name: title || url.hostname, type: 'map', enabled: true, proxy: 'direct', url: origin, key }
      entries.push(connection)
    }
    row.connectionId = connection.id
    row.url = scrubLegacyKey(row.url)
    changed = true
  }
  for (const kind of ['imagery', 'terrain', 'rasterOverlays']) {
    for (const row of config.mapCatalog[kind] || []) {
      const inheritedConnection = row.connectionId || ''
      protect(row, row.name, row.subdomains)
      for (const frame of row.frames || []) {
        // Binding a freshly imported base URL must not route unrelated frames to its origin.
        if (row.connectionId !== inheritedConnection && frame.connectionId === undefined) frame.connectionId = inheritedConnection
        protect(frame, row.name, row.subdomains)
      }
    }
  }
  return changed
}

/** Keep signed queries byte-for-byte for this Host run. Disk stores a renewable reference. */
export function catalogSignatures(catalog, live, saving = false) {
  if (!catalog) return catalog
  const copy = structuredClone(catalog)
  for (const kind of ['imagery', 'terrain', 'rasterOverlays']) {
    for (const source of copy[kind] || []) {
      for (const row of [source, ...(source.frames || [])]) {
        if (typeof row.url !== 'string' || !row.url.includes('?')) continue
        if (!saving) {
          row.url = live?.get(row.url) ?? row.url
          continue
        }
        const params = new URLSearchParams(row.url.split('?').slice(1).join('?').split('#')[0])
        if (![...params.keys()].some(isSignature)) continue
        const id = createHash('sha256').update(row.url).digest('hex')
        const ref = row.url.split('?')[0] + SIGNED_REFERENCE + id
        live.set(ref, row.url)
        row.url = ref
      }
    }
  }
  return copy
}
