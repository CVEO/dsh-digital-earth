import { isMapKey, isSignature } from '../shared/source-url.js'
import { catalogSignatures, protectCatalogUrls } from './map-credentials.js'
import { PROVIDER_PRESETS, BUILTIN_PROVIDERS, legacyMapConnectionId, linkLegacyMapSources } from '../shared/provider-presets.js'
import { normalizeTemplate } from './provider-template.js'
import { resolveSystemProxyUrl } from './system-proxy.js'
import { EnvHttpProxyAgent, ProxyAgent } from 'undici'
import { readFile } from 'node:fs/promises'
import { PLACE_KEY_FILE, PROVIDERS_FILE, SOURCES_FILE } from './constants.js'
import { serialized, writeJsonAtomic } from './fs-util.js'

export const PLACE_TYPES = Object.keys(PROVIDER_PRESETS)
export const DEFAULT_ENABLED = Object.freeze({ tianditu: true, amap: true, photon: false, nominatim: false, ion: false, wikidata: false })
const hasKey = type => PROVIDER_PRESETS[type]?.needsKey || PROVIDER_PRESETS[type]?.optionalKey
export const geocodes = entry => PROVIDER_PRESETS[entry.type]?.kinds.includes('geocode')
const validKey = (key, type) => type === 'ion' || PROVIDER_PRESETS[type]?.optionalKey
  ? /^[!-~]{1,4096}$/.test(key)
  : TOKEN_PATTERN.test(key)
const credentialParam = isMapKey
const keyText = value => typeof value === 'string' ? value.trim() : ''
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/
const CONFIG_VERSION = 4
// A legacy source catalog can contain 28 temporal layers with 60 independent frame endpoints each.
const MAX_PROVIDERS = 2048
const label = value => typeof value === 'string' ? value.trim().slice(0, 400) : ''
const fail = (status, code) => Object.assign(new Error(code), { status, code })
const isBuiltinId = id => BUILTIN_PROVIDERS.includes(id)

export function entryNeedsKey(entry) {
  return Boolean(PROVIDER_PRESETS[entry.type].needsKey || (entry.template && Object.values(entry.template.params).some(value => value.includes('{key}'))))
}

export function placeCapabilities(entry) {
  if (entry.type !== 'amap' || entry.template || !/\/v[35]\/place\/text\/?$/.test(new URL(entry.url).pathname)) return {}
  return { scopes: ['around', 'polygon', 'tips', 'address', 'district'], resolvePoi: true }
}

/** A service URL we are willing to store and call: absolute http(s), no template junk. */
function serviceUrl(value) {
  if (typeof value !== 'string' || value.length > 400) return ''
  const text = value.trim()
  if (text.length < 8) return ''
  try {
    const url = new URL(text)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && !url.hash && !url.search.includes('{') ? url.href : ''
  } catch { return '' }
}

function connectionOptions(entry, type) {
  let proxy = entry.proxy ?? PROVIDER_PRESETS[type].proxy ?? 'direct'
  if (proxy !== 'direct' && proxy !== 'system') {
    const url = serviceUrl(proxy)
    if (!url || new URL(url).pathname !== '/' || new URL(url).search) throw fail(400, 'input')
    proxy = url
  }
  return { proxy, ...(type === 'http' && { template: normalizeTemplate(entry.template) }) }
}

const builtinProvider = (type, { enabled, url, key } = {}) => ({
  id: type,
  name: '',
  type,
  url: serviceUrl(url) || PROVIDER_PRESETS[type].url,
  enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_ENABLED[type],
  ...connectionOptions({}, type),
  ...(key ? { key } : {}),
})

/** Normalize one stored entry; returns null when it is not storable at all. */
function normalizeProvider(entry, seen = new Set()) {
  if (!entry || typeof entry !== 'object') return null
  const id = label(entry.id)
  const type = label(entry.type)
  if (!ID_PATTERN.test(id) || seen.has(id) || !PLACE_TYPES.includes(type)) return null
  if ((isBuiltinId(id) || type === 'wikidata') && id !== type) return null
  const name = label(entry.name).slice(0, 120)
  if (!isBuiltinId(id) && !name) return null
  const address = serviceUrl(entry.url) || PROVIDER_PRESETS[type].url
  if (!address) return null
  const endpoint = new URL(address)
  let key = keyText(entry.key)
  for (const [name, value] of [...endpoint.searchParams]) {
    if (credentialParam(name)) {
      if (!key && validKey(value, type)) key = value
      endpoint.searchParams.delete(name)
    }
  }
  const url = endpoint.href
  return {
    id,
    name,
    type,
    url,
    enabled: typeof entry.enabled === 'boolean' ? entry.enabled : (DEFAULT_ENABLED[type] ?? true),
    ...connectionOptions(entry, type),
    ...(hasKey(type) && key && validKey(key, type) ? { key } : {}),
  }
}

/**
 * Normalize a stored config. Older files are migrated on read:
 *   v1 `{token}` → v2 `{provider, keys}` → v3 `{provider, keys, enabled}` → v4
 * `{version, selected, providers}`. Built-in providers always exist; custom ones
 * are kept in file order. `env` only seeds the built-in service URLs of a legacy
 * file, so `DSH_PHOTON_SEARCH_URL` / `DSH_NOMINATIM_SEARCH_URL` keep working.
 */
export function normalizePlaceConfig(raw, env = {}) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const legacyKeys = source.keys && typeof source.keys === 'object' ? source.keys : {}
  const enabledMap = source.enabled && typeof source.enabled === 'object' ? source.enabled : {}
  const stored = Array.isArray(source.providers) ? source.providers.filter((entry) => entry && typeof entry === 'object') : null
  const providers = []
  const seen = new Set()
  for (const type of BUILTIN_PROVIDERS) {
    const found = stored?.find((entry) => label(entry.id) === type && label(entry.type) === type)
    const key = keyText(found?.key) || label(type === 'tianditu' ? legacyKeys.tianditu ?? source.token : legacyKeys[type])
    const valid = key && validKey(key, type) ? key : ''
    const seeded = found
      ? normalizeProvider({ ...found, key: valid }, seen)
      : builtinProvider(type, {
          enabled: enabledMap[type],
          url: label(env[type === 'photon' ? 'DSH_PHOTON_SEARCH_URL' : type === 'nominatim' ? 'DSH_NOMINATIM_SEARCH_URL' : '']),
          key: valid,
        })
    if (!seeded) continue
    seen.add(type)
    providers.push(seeded)
  }
  for (const entry of stored ?? []) {
    if (isBuiltinId(label(entry.id))) continue
    const extra = normalizeProvider(entry, seen)
    if (!extra || providers.length >= MAX_PROVIDERS) continue
    seen.add(extra.id)
    providers.push(extra)
  }
  const selected = label(source.selected ?? source.provider)
  return {
    version: CONFIG_VERSION,
    selected: providers.some((entry) => entry.id === selected) ? selected : '',
    providers,
  }
}

/**
 * Validate a provider list coming from the settings tab. Keys are handled apart
 * (the panel never receives them back), so this only checks the editable fields.
 */
export function validateProviders(entries) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_PROVIDERS) throw fail(400, 'input')
  const seen = new Set()
  const out = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') throw fail(400, 'input')
    const id = label(entry.id)
    const type = label(entry.type)
    if (!ID_PATTERN.test(id) || seen.has(id) || !PLACE_TYPES.includes(type)) throw fail(400, 'input')
    if ((isBuiltinId(id) || type === 'wikidata') && id !== type) throw fail(400, 'input')
    const name = label(entry.name).slice(0, 120)
    if (!isBuiltinId(id) && !name) throw fail(400, 'input')
    const url = serviceUrl(entry.url)
    if (!url || [...new URL(url).searchParams.keys()].some(credentialParam)) throw fail(400, 'input')
    if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') throw fail(400, 'input')
    seen.add(id)
    out.push({ id, name, type, url, enabled: typeof entry.enabled === 'boolean' ? entry.enabled : (DEFAULT_ENABLED[type] ?? true), ...connectionOptions(entry, type) })
  }
  for (const type of BUILTIN_PROVIDERS) if (type !== 'wikidata' && !seen.has(type)) throw fail(400, 'input')
  return out
}

async function load(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) }
  catch (err) { if (err.code === 'ENOENT') return null; throw err }
}

const snapshots = new Map()
const signedCatalogs = new Map()

async function persist(file, config) {
  const secrets = Object.create(null)
  const providers = config.providers.map(({ key, ...entry }) => {
    if (key) secrets[entry.id] = key
    return entry
  })
  const signed = new Map()
  const mapCatalog = catalogSignatures(config.mapCatalog, signed, true)
  await writeJsonAtomic(file, { version: 1, catalogCredentialsVersion: 1, providers, bindings: { ...config.bindings, geocode: config.selected }, secrets, ...(mapCatalog && { mapCatalog }) }, { mode: 0o600 })
  if (signed.size) signedCatalogs.set(file, signed)
  else signedCatalogs.delete(file)
  snapshots.delete(file)
}

async function readConfig(file, legacyFile, env, sourceFile = file === PROVIDERS_FILE && SOURCES_FILE) {
  const data = await load(file)
  if (data?.bindings && Array.isArray(data.providers)) {
    const config = { ...normalizePlaceConfig({
      selected: data.bindings.geocode,
      providers: data.providers.map(entry => ({ ...entry, key: data.secrets?.[entry.id] })),
    }, env), bindings: data.bindings, mapCatalog: catalogSignatures(data.mapCatalog, signedCatalogs.get(file)) }
    if (config.mapCatalog && data.catalogCredentialsVersion !== 1) {
      protectCatalogUrls(config)
      await persist(file, config)
    }
    return config
  }
  const config = normalizePlaceConfig(data ?? (legacyFile && await load(legacyFile)), env)
  config.bindings = {}
  const sources = sourceFile && await load(sourceFile)
  if (sources) {
    const ids = new Set(config.providers.map(item => item.id))
    for (const kind of ['imagery', 'terrain', 'rasterOverlays']) {
      for (const source of Array.isArray(sources[kind]) ? sources[kind] : []) {
        if (!source || source.connectionId !== undefined) continue
        const add = (url, id, name, main) => {
          if (!url || !id) return null
          let endpoint
          try { endpoint = new URL(url.replace('{s}', source.subdomains?.[0] || '0')) } catch { return null }
          if (!serviceUrl(endpoint.origin) || [...endpoint.searchParams.keys()].some(isSignature)) return null
          const credential = [...endpoint.searchParams].find(([param, value]) =>
            credentialParam(param) && validKey(value, 'map') && !/[{}]/.test(value))
          const key = credential?.[1]
          const origin = endpoint.origin + '/'
          if (main?.url === origin && main.key === key) return main
          if (ids.has(id)) return null
          const entry = { id, name: label(name || id).slice(0, 120), type: 'map', enabled: true,
            proxy: key ? 'system' : 'direct', url: origin, ...(key && { key }) }
          config.providers.push(entry)
          ids.add(id)
          return entry
        }
        const main = add(source.url, legacyMapConnectionId(kind, source), source.name || source.id)
        for (const [index, frame] of (Array.isArray(source.frames) ? source.frames : []).entries()) {
          add(frame?.url, legacyMapConnectionId(kind, { id: `${source.id}:${index}` }), [source.name, frame?.label].filter(Boolean).join(' · '), main)
        }
      }
    }
    config.mapCatalog = linkLegacyMapSources(sources, config.providers)
    for (const kind of ['imagery', 'terrain']) {
      const current = Array.isArray(config.mapCatalog[kind]) && config.mapCatalog[kind].find(item => item?.id === sources.settings?.[kind])
      if (current?.connectionId) config.bindings[kind] = current.connectionId
    }
  }
  await persist(file, config)
  return config
}

// A viewport can request hundreds of tiles per second. Share one short-lived
// snapshot across those lookups; settings writes invalidate it immediately.
async function resourceCatalog(file) {
  const cached = snapshots.get(file)
  if (cached && cached.expires > Date.now()) return cached.pending
  const pending = serialized(file, () => readConfig(file, file === PROVIDERS_FILE && PLACE_KEY_FILE, process.env))
  if (snapshots.size >= 16) snapshots.delete(snapshots.keys().next().value)
  snapshots.set(file, { expires: Date.now() + 1000, pending })
  return pending
}

export async function getMapCatalog(keyFile = PROVIDERS_FILE) {
  return (await resourceCatalog(keyFile)).mapCatalog ?? null
}

export async function saveMapCatalog(catalog, keyFile = PROVIDERS_FILE) {
  return serialized(keyFile, async () => {
    const config = await readConfig(keyFile, keyFile === PROVIDERS_FILE && PLACE_KEY_FILE, process.env)
    config.mapCatalog = structuredClone(catalog)
    protectCatalogUrls(config)
    for (const kind of ['imagery', 'terrain']) {
      const active = config.mapCatalog[kind]?.find(source => source.id === catalog.settings?.[kind])
      if (active?.connectionId) config.bindings[kind] = active.connectionId
      else delete config.bindings[kind]
    }
    await persist(keyFile, config)
    return config.mapCatalog
  })
}

export async function listMapConnections(keyFile = PROVIDERS_FILE) {
  const config = await resourceCatalog(keyFile)
  return config.providers.filter(item => PROVIDER_PRESETS[item.type].kinds.includes('imagery') || PROVIDER_PRESETS[item.type].kinds.includes('terrain'))
    .map(({ key, ...item }) => ({ ...item, kinds: PROVIDER_PRESETS[item.type].kinds, configured: Boolean(key || item.id === 'tianditu' && process.env.TIANDITU_TOKEN) }))
}

export async function resolveConnection(id, keyFile = PROVIDERS_FILE) {
  const config = await resourceCatalog(keyFile)
  const entry = config.providers.find(item => item.id === id && item.enabled)
  if (!entry) return null
  return { ...entry, key: id === 'tianditu' && process.env.TIANDITU_TOKEN || entry.key || '' }
}

const dispatchers = new Map()
export async function fetchConnection(connection, url, init = {}, fetchImpl = globalThis.fetch) {
  const proxy = connection.proxy || 'direct'
  if (proxy === 'direct') return fetchImpl(url, init)
  let targetProxy = proxy
  if (proxy === 'system' && fetchImpl === globalThis.fetch) {
    const resolved = await resolveSystemProxyUrl()
    if (resolved) targetProxy = resolved
  }
  let dispatcher = dispatchers.get(targetProxy)
  if (!dispatcher) {
    dispatcher = targetProxy === 'system' ? new EnvHttpProxyAgent() : new ProxyAgent(targetProxy)
    dispatchers.set(targetProxy, dispatcher)
    if (dispatchers.size > 64) {
      const oldest = dispatchers.keys().next().value
      void dispatchers.get(oldest).close().catch(() => {})
      dispatchers.delete(oldest)
    }
  }
  return fetchImpl(url, { ...init, dispatcher })
}

export function createProviderStore({ env = process.env, keyFile = PROVIDERS_FILE, legacyFile = keyFile === PROVIDERS_FILE && PLACE_KEY_FILE, sourceFile = keyFile === PROVIDERS_FILE && SOURCES_FILE } = {}) {
  const managedToken = label(env.TIANDITU_TOKEN)
  const keyOf = (entry) => (entry.id === 'tianditu' && managedToken ? managedToken : entry.key ?? '')
  const read = () => readConfig(keyFile, legacyFile, env, sourceFile)

  /** Selected provider while it is enabled, else a keyed one, else the first enabled. */
  function defaultProvider(config) {
    const enabled = config.providers.filter((entry) => entry.enabled && geocodes(entry))
    if (config.selected && enabled.some((entry) => entry.id === config.selected)) return config.selected
    const keyed = enabled.find((entry) => PROVIDER_PRESETS[entry.type].needsKey && keyOf(entry))
    return keyed?.id ?? enabled[0]?.id ?? ''
  }

  function describe(config) {
    return {
      version: CONFIG_VERSION,
      // A choice only counts while its provider is enabled, so the panel can show
      // the usable default instead of one it cannot query.
      selected: config.selected && config.providers.some((entry) => entry.id === config.selected && entry.enabled) ? config.selected : '',
      provider: defaultProvider(config),
      providers: config.providers.map((entry) => ({
        id: entry.id,
        name: entry.name,
        type: entry.type,
        url: entry.url,
        enabled: entry.enabled,
        builtin: isBuiltinId(entry.id),
        needsKey: entryNeedsKey(entry),
        ...placeCapabilities(entry),
        kinds: PROVIDER_PRESETS[entry.type].kinds,
        ...connectionOptions(entry, entry.type),
        configured: Boolean(keyOf(entry)),
        managed: entry.id === 'tianditu' && Boolean(managedToken),
      })),
    }
  }

  async function update(body) {
    return serialized(keyFile, async () => {
      const current = await read()
      const next = { ...current, providers: [...current.providers] }
      let changed = false
      if (body?.providers !== undefined) {
        // Keys never travel with the list: keep the stored one per id unless the
        // panel explicitly sends a replacement or an empty string.
        const incoming = validateProviders(body.providers)
        if (!incoming.some(entry => entry.id === 'wikidata')) incoming.push(current.providers.find(entry => entry.id === 'wikidata'))
        next.providers = incoming.map((entry) => {
          const previous = current.providers.find((item) => item.id === entry.id)
          if (isBuiltinId(entry.id) && entry.url !== previous?.url) throw fail(400, 'input')
          const raw = body.providers.find((item) => label(item?.id) === entry.id)
          const key = raw?.key
          if (key === undefined) {
            const retain = previous?.type === entry.type && previous.url === entry.url && hasKey(entry.type)
            return retain && previous.key ? { ...entry, key: previous.key } : entry
          }
          if (managedToken && entry.id === 'tianditu') throw fail(400, 'managed')
          const text = keyText(key)
          if (!text) return entry
          if (!validKey(text, entry.type)) throw fail(400, 'input')
          return { ...entry, key: text }
        })
        changed = true
      }
      if (body?.selected !== undefined) {
        const id = label(body.selected)
        if (id !== '' && !next.providers.some((entry) => entry.id === id && geocodes(entry))) throw fail(400, 'input')
        next.selected = id
        changed = true
      }
      const incomingKeys = body?.keys && typeof body.keys === 'object' ? body.keys : null
      if (incomingKeys) {
        for (const [id, value] of Object.entries(incomingKeys)) {
          const index = next.providers.findIndex((entry) => entry.id === id)
          if (index < 0) throw fail(400, 'input')
          if (managedToken && id === 'tianditu') throw fail(400, 'managed')
          const text = keyText(value)
          const entry = { ...next.providers[index] }
          if (!text) delete entry.key
          else if (!validKey(text, entry.type)) throw fail(400, 'input')
          else entry.key = text
          next.providers[index] = entry
          changed = true
        }
      }
      if (!changed) throw fail(400, 'input')
      if (!next.providers.some(item => item.id === next.selected && geocodes(item))) next.selected = ''
      next.bindings = Object.fromEntries(Object.entries(next.bindings ?? {}).filter(([kind, id]) =>
        kind !== 'geocode' && next.providers.some(item => item.id === id)))
      await persist(keyFile, next)
      return describe(next)
    })
  }

  return { get: () => serialized(keyFile, read), describe, defaultProvider, keyOf, update }
}
