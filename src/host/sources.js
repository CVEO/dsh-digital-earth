/**
 * Imagery/terrain source catalog: defaults, normalization, persistence and routes.
 *
 * v1.5 host split: implementation moved verbatim from the index.js monolith.
 */
import { promises as fs } from 'node:fs'
import { getMapCatalog, listMapConnections, saveMapCatalog } from './place-search.js'
import { linkLegacyMapSources } from '../shared/provider-presets.js'
import { DEFAULT_SOURCES, cloneDefaults, WORLD_IMAGERY_ID, WORLD_IMAGERY_URL, OFFLINE_ID, regionalImagery, restoredImageryId, orderMapSources, MAP_SOURCE_TYPES } from '../shared/map-sources.js'
import { MAX_IMAGERY_SOURCES, MAX_SOURCES_BODY, MAX_TERRAIN_SOURCES, SOURCES_FILE, THEME_MODES } from './constants.js'
import { cleanId, cleanLevel, cleanText, cleanUrl } from './sanitize.js'
import { normalizeTemporalImagery } from './raster-time.js'
import { sendJson, sendText } from './http.js'

/**
 * Render-quality tiers accepted from the catalog. Kept in sync with
 * src/client/scene/quality.js by test/v16-quality.test.mjs.
 */
const QUALITY_MODES = new Set(['balanced', 'high'])

/** Maximum number of L3 raster overlays the catalog accepts (each is a GPU layer). */
const MAX_RASTER_OVERLAYS = 8
const LEGACY_WORLD_IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'

function mapMetadata(raw) {
  const credit = cleanText(raw.credit, 200)
  const approvalNumber = cleanText(raw.approvalNumber, 80)
  const creditUrl = cleanUrl(raw.creditUrl)
  const coordinateReference = ['WGS84','CGCS2000','GCJ02','BD09'].includes(raw.coordinateReference) && raw.coordinateReference
  // A user-editable catalog may restrict output. It cannot grant analysis rights.
  const denied = ['analysis', 'capture', 'report'].filter(key => raw.usage?.[key] === false)
  return { ...(credit && { credit }), ...(approvalNumber && { approvalNumber }), ...(creditUrl && { creditUrl }),
    ...(denied.length && { usage: Object.fromEntries(denied.map(key => [key, false])) }),
    ...(coordinateReference && { coordinateReference }) }
}

// Host presets do not include signed URLs. Session grants stay on the mounted layer.
function approvedMeshes(){
  try{
    const specs=JSON.parse(process.env.DSH_EARTH_ANALYSIS_3DTILES||'[]')
    return specs.filter(s=>s&&typeof s.url==='string'&&/^https?:\/\/[^@?#]+$/i.test(s.url)&&
      typeof s.id==='string'&&s.id&&typeof s.revision==='string'&&s.revision&&
      Number.isFinite(s.resolution)&&s.resolution>0).map(({url,id,revision,resolution})=>({url,id,revision,resolution}))
  }catch{return []}
}

function approvedImagery(source) {
  if (!['xyz','wmts'].includes(source.type) || source.usage?.analysis === false || source.connectionId) return false
  try {
    const urls = JSON.parse((source.type==='xyz'?process.env.DSH_EARTH_ANALYSIS_XYZ:process.env.DSH_EARTH_ANALYSIS_WMTS) || '[]')
    return Array.isArray(urls) && (source.frames ?? [source]).every(frame => urls.includes(frame.url) && !frame.connectionId)
  } catch { return false }
}

function normalizeSource(kind, raw, index) {
  if (raw === null || typeof raw !== 'object') return null
  const type = cleanText(raw.type, 16).toLowerCase()
  if (kind === 'imagery' && raw.id === OFFLINE_ID && type === 'offline') return { ...DEFAULT_SOURCES.imagery.find(row => row.id === OFFLINE_ID) }
  if (!MAP_SOURCE_TYPES[kind].includes(type)) return null
  const connectionId = typeof raw.connectionId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(raw.connectionId) ? raw.connectionId : ''
  if (type === 'ion') {
    const assetId = Number(raw.assetId)
    if (!connectionId || !Number.isSafeInteger(assetId) || assetId < 1) return null
    return {
      id: cleanId(raw.id, `${kind}-${index + 1}`),
      name: cleanText(raw.name, 60) || `${kind} ${index + 1}`,
      type, connectionId, assetId, ...mapMetadata(raw),
      ...(kind === 'terrain' && raw.requestVertexNormals === true && { requestVertexNormals: true }),
      ...(kind === 'terrain' && raw.requestWaterMask === true && { requestWaterMask: true }),
    }
  }
  let url = ''
  let temporal = null
  if (kind === 'imagery') {
    temporal = normalizeTemporalImagery(raw, type)
    if (!temporal.ok) return null
    url = temporal.url
  } else {
    url = cleanUrl(raw.url)
    if (url === '') return null
  }
  const source = {
    id: cleanId(raw.id, `${kind}-${index + 1}`),
    name: cleanText(raw.name, 60) || `${kind} ${index + 1}`,
    type,
    url,
    ...(typeof raw.connectionId === 'string' && { connectionId }),
  }
  Object.assign(source, mapMetadata(raw))
  if (kind === 'imagery') {
    const maximumLevel = cleanLevel(raw.maximumLevel)
    if (maximumLevel !== undefined) source.maximumLevel = maximumLevel
    if (raw.tilingScheme === 'geographic' || raw.tilingScheme === 'web-mercator') source.tilingScheme = raw.tilingScheme
    if (raw.reverseY === true) source.reverseY = true
    const subdomains = Array.isArray(raw.subdomains)
      ? raw.subdomains.map((item) => cleanText(item, 8)).filter((item) => item !== '').slice(0, 8)
      : []
    if (subdomains.length > 0) source.subdomains = subdomains
    const layers = cleanText(raw.layers, 200)
    if (layers !== '') source.layers = layers
    if (temporal.frames) source.frames = temporal.frames
    if (temporal.times) source.times = temporal.times
    if (approvedImagery(source)) source.usage = { ...source.usage, analysis:true }
  } else {
    if (raw.requestVertexNormals === true) source.requestVertexNormals = true
    if (raw.requestWaterMask === true) source.requestWaterMask = true
  }
  return source
}

function normalizeSourceList(kind, raw, fallback) {
  if (!Array.isArray(raw)) return fallback.map((source) => ({ ...source }))
  const limit = kind === 'imagery' ? MAX_IMAGERY_SOURCES : MAX_TERRAIN_SOURCES
  const seen = new Set()
  const sources = []
  for (const [index, item] of raw.slice(0, limit).entries()) {
    const source = normalizeSource(kind, item, index)
    if (source === null) continue
    while (seen.has(source.id)) source.id = `${source.id}-${sources.length + 1}`
    seen.add(source.id)
    sources.push(source)
  }
  return sources
}

/**
 * Normalize the L3 raster-overlay list: an overlay is an imagery source plus an
 * opacity (0..1) and a visibility flag. Invalid entries are dropped rather than
 * failing the whole catalog, and ids are de-duplicated the same way source lists
 * are, so a hand-edited sources.json cannot break the panel.
 */
function normalizeRasterOverlays(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const overlays = []
  for (const [index, item] of raw.slice(0, MAX_RASTER_OVERLAYS * 4).entries()) {
    if (overlays.length >= MAX_RASTER_OVERLAYS) break
    const source = normalizeSource('imagery', item, index)
    if (source === null) continue
    while (seen.has(source.id)) source.id = `${source.id}-${overlays.length + 1}`
    seen.add(source.id)
    const rawOpacity = item.opacity
    const opacity = Number.isFinite(rawOpacity) ? Math.min(1, Math.max(0, rawOpacity)) : 1
    overlays.push({ ...source, opacity, visible: item.visible !== false })
  }
  return overlays
}

/** Pick a stored selection id, but only when it still exists in the list. */
function cleanSelection(value, sources) {
  if (typeof value !== 'string') return null
  return sources.some((source) => source.id === value) ? value : null
}

/** Append built-in presets that the user has not seen yet (id-based, keeps order). */
function withBuiltins(list, builtins, limit) {
  const seen = new Set(list.map((source) => source.id))
  const merged = [...list]
  for (const source of builtins) {
    if (merged.length >= limit) break
    if (seen.has(source.id)) continue
    merged.push({ ...source })
  }
  return merged
}

/** Retired featureless stock Esri canvas/relief/ocean layers pruned during catalog upgrade. */
const RETIRED_STOCK_IMAGERY = new Map([
  ['esri-light-gray', 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer'],
  ['esri-shaded-relief', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer'],
  ['esri-world-ocean', 'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer'],
  ['esri-world-hillshade', 'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer'],
])

const normalizeImageryUrl = (url) => (typeof url === 'string' ? url.trim().replace(/\/+$/, '').toLowerCase() : '')

function pruneRetiredStockImagery(list, activeId) {
  return list.filter((source) => {
    if (source.id === activeId) return true
    const retiredUrl = RETIRED_STOCK_IMAGERY.get(source.id)
    if (!retiredUrl) return true
    return normalizeImageryUrl(source.url) !== normalizeImageryUrl(retiredUrl)
  })
}

function migrateStockImagery(source, legacyLabels) {
  if (source.id === 'tianditu-imagery' || source.id === 'tianditu-vector') {
    const id = restoredImageryId(source.id, [], legacyLabels)
    const preset = DEFAULT_SOURCES.imagery.find(row => row.id === id)
    if (source.url === preset.url) {
      const oldName = preset.name.split('（')[0]
      return { ...source, id, name: source.name === oldName ? preset.name : source.name }
    }
  }
  if (source.id !== WORLD_IMAGERY_ID || source.type !== 'xyz') return source
  const normalized = normalizeImageryUrl(source.url)
  if (
    normalized === normalizeImageryUrl(LEGACY_WORLD_IMAGERY_URL) ||
    normalized === normalizeImageryUrl(WORLD_IMAGERY_URL)
  ) {
    return { ...source, url: WORLD_IMAGERY_URL, tilingScheme: 'geographic' }
  }
  return source
}

/** Turn arbitrary request JSON into the catalog persisted on disk. */
export function normalizeConfig(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const theme = THEME_MODES.has(input.settings?.theme) ? input.settings.theme : 'auto'
  // The layer list and HUD default to visible; only an explicit false hides
  // them, so catalogs written by older versions keep both controls visible.
  const showLayers = input.settings?.showLayers !== false
  const showHud = input.settings?.showHud !== false
  // Render quality and terrain occlusion are client-side render choices, but the
  // catalog is the single persisted copy of the settings, so they must survive
  // normalization (dropping them here silently reset the user's choice).
  const quality = QUALITY_MODES.has(input.settings?.quality) ? input.settings.quality : 'balanced'
  const terrainDepthTest = input.settings?.terrainDepthTest === true
  // HUD detail is off unless explicitly enabled, so catalogs written by older
  // versions keep the five-number instrument.
  const hudDetailed = input.settings?.hudDetailed === true
  const legacyLabels = input.settings?.tiandituLabels !== false
  let rows = normalizeSourceList('imagery', input.imagery, DEFAULT_SOURCES.imagery).map(row => migrateStockImagery(row, legacyLabels))
  const hasWorldImagery = rows.some(row => row.id === WORLD_IMAGERY_ID)
  rows = rows.flatMap(row => {
    if (row.id !== 'esri-satellite' || normalizeImageryUrl(row.url) !== 'https://ibasemaps-api.arcgis.com/arcgis/rest/services/world_imagery/mapserver') return [row]
    return hasWorldImagery ? [] : [{ ...DEFAULT_SOURCES.imagery.find(item => item.id === WORLD_IMAGERY_ID) }]
  })
  const imagery = withBuiltins(
    pruneRetiredStockImagery(
      rows,
      input.settings?.imagery,
    ),
    DEFAULT_SOURCES.imagery,
    MAX_IMAGERY_SOURCES,
  )
  const terrain = withBuiltins(
    normalizeSourceList('terrain', input.terrain, DEFAULT_SOURCES.terrain),
    DEFAULT_SOURCES.terrain,
    MAX_TERRAIN_SOURCES,
  )
  // A missing selection (older file, first run) falls back to the default choice;
  // an explicit `null` means "basemap/terrain deliberately off" and is preserved.
  const selection = (value, list, fallback) =>
    value === undefined ? cleanSelection(fallback, list) : cleanSelection(value, list)
  return {
    ...(process.env.DSH_EARTH_ANALYSIS_3DTILES?{analysisMeshes:approvedMeshes()}:{}),
    imagery: orderMapSources('imagery', imagery, input.settings?.region),
    terrain: orderMapSources('terrain', terrain, input.settings?.region),
    rasterOverlays: normalizeRasterOverlays(input.rasterOverlays),
    settings: {
      theme,
      region: ['cn','global'].includes(input.settings?.region) ? input.settings.region : '',
      tiandituLabels: legacyLabels,
      imagery: selection(restoredImageryId(input.settings?.imagery, imagery, legacyLabels), imagery, regionalImagery(input.settings?.region)),
      terrain: selection(input.settings?.terrain, terrain, DEFAULT_SOURCES.settings.terrain),
      screenshotHud: input.settings?.screenshotHud === true,
      showLayers,
      showHud,
      quality,
      terrainDepthTest,
      hudDetailed,
      agentSelect: input.settings?.agentSelect === true,
    },
  }
}


/** Link legacy map rows after the credential store has imported their endpoints. */
export function migrateMapCatalog(legacy, connections) {
  return normalizeConfig(linkLegacyMapSources(legacy, connections))
}

export async function readSources() {
  const current = await getMapCatalog()
  if (current) return normalizeConfig(current)
  let legacy
  try {
    legacy = JSON.parse(await fs.readFile(SOURCES_FILE, 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') return cloneDefaults()
    throw err
  }
  return migrateMapCatalog(legacy, await listMapConnections())
}

export async function sourcesHandler(req, res) {
  try { sendJson(res, 200, { config: await readSources(), defaults: cloneDefaults() }) }
  catch { sendText(res, 500, 'could not read map sources') }
}

/** PUT: replace the catalog, normalised so a malformed entry cannot reach Cesium. */
export async function saveSourcesHandler(req, res, onSaved) {
  let body = ''
  try {
    for await (const chunk of req) {
      body += chunk
      if (body.length > MAX_SOURCES_BODY) {
        req.destroy()
        return sendText(res, 413, 'payload too large')
      }
    }
  } catch {
    return sendText(res, 400, 'bad request')
  }
  let parsed
  try {
    parsed = JSON.parse(body)
  } catch {
    return sendText(res, 400, 'invalid json')
  }
  let config = normalizeConfig(parsed)
  try {
    config = await saveMapCatalog(config)
  } catch (error) {
    return sendText(res, error.status || 500, `save failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  onSaved?.(config)
  sendJson(res, 200, { config })
}
