import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { queryVector, vectorFeatures } from '../../shared/vector-query.js'
import { SCENE_TIMEOUT_MS } from '../constants.js'
import { isUncPath, isWithinDirectory, realPathOr } from '../paths.js'
import { PANEL_CLOSED_MESSAGE, resolveSessionTarget, scrubToken } from '../session.js'

const MAX_GEOJSON_BYTES = 8 * 1024 * 1024
const error = (code, message, next) => new Error('[' + code + '] ' + message + ' next: ' + next)
const invalid = (message) => error('invalid_select', message, 'Check earth_select parameters.')

const PARAMETERS = {
  type: 'object',
  required: ['source'],
  additionalProperties: false,
  properties: {
    source: { type: 'string', description: 'scene lists loaded vector layers; layer:<id> queries one; places lists provider aliases; place or place:<alias> searches names; an approved absolute .geojson path queries a local dataset.' },
    name: { type: 'string', maxLength: 160, description: 'Name substring for vectors, or place query for a configured provider. Include city/country to disambiguate places.' },
    id: { type: 'string', maxLength: 256, description: 'Exact ID from a result for the same vector source.' },
    field: { type: 'string', maxLength: 120, description: 'Exact attribute field name, paired with equals.' },
    equals: { type: ['string', 'number', 'boolean', 'null'], description: 'Attribute value matched without coercion.' },
    bbox: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'number' }, description: 'WGS84 west,south,east,north. Match vector geometry intersecting the box.' },
    geometry: { type: 'boolean', description: 'Include small geometry for one exact vector ID.' },
    limit: { type: 'integer', minimum: 1, maximum: 8, description: 'Maximum rows, default 5.' },
    offset: { type: 'integer', minimum: 0, description: 'Pagination offset for vector data and source lists.' },
  },
}

function normalize(args) {
  const source = typeof args?.source === 'string' ? args.source.trim() : ''
  if (!source || source.length > 1024 || /[\u0000-\u001f]/.test(source)) throw invalid('Provide a valid source.')
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(PARAMETERS.properties, key)) throw invalid('Unknown argument: ' + key)
  }
  const request = { source, limit: args.limit ?? 5 }
  if (args.offset !== undefined) {
    if (!Number.isSafeInteger(args.offset) || args.offset < 0) throw invalid('Offset must be a nonnegative safe integer.')
    request.offset = args.offset
  }
  if (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > 8) throw invalid('Limit must be 1–8.')
  for (const key of ['name', 'id', 'field']) {
    if (args[key] === undefined) continue
    if (typeof args[key] !== 'string' || !args[key].trim() ||
        args[key].length > PARAMETERS.properties[key].maxLength) throw invalid('Invalid ' + key + '.')
    request[key] = key === 'id' ? args[key] : args[key].trim()
  }
  const hasValue = Object.hasOwn(args, 'equals')
  if (Boolean(request.field) !== hasValue || (hasValue && !(args.equals === null ||
      typeof args.equals === 'boolean' || Number.isFinite(args.equals) ||
      (typeof args.equals === 'string' && args.equals.length <= 128)))) throw invalid('Use field and a scalar equals value together.')
  if (hasValue) request.equals = args.equals
  if (args.geometry !== undefined && typeof args.geometry !== 'boolean') throw invalid('Geometry must be a boolean.')
  if (args.geometry && !request.id) throw invalid('Geometry requires an exact vector ID.')
  if (args.geometry) request.geometry = true
  if (args.bbox !== undefined) {
    const box = args.bbox
    if (!Array.isArray(box) || box.length !== 4 ||
        !box.every((v, i) => Number.isFinite(v) && Math.abs(v) <= (i % 2 ? 90 : 180)) ||
        box[2] < box[0] || box[3] < box[1]) throw invalid('Use a non-wrapping WGS84 bbox.')
    request.bbox = box
  }
  return request
}

async function readVectorFile(path, allowedDirs, signal) {
  if (!isAbsolute(path) || isUncPath(path) || !/\.geojson$/i.test(path)) {
    throw invalid('Use an approved absolute .geojson path.')
  }
  const denied = () => error('access_denied', 'The GeoJSON is outside approved folders or unavailable.', 'Open its folder in Digital Earth, then try again.')
  // Check the lexical path before touching disk, and check the resolved target afterward.
  const roots = [...allowedDirs]
  const allowed = (target, candidates) => candidates.some((root) => isWithinDirectory(target, root))
  if (!allowed(path, roots)) throw denied()
  const target = await realpath(path).catch(() => null)
  const resolvedRoots = await Promise.all(roots.map((root) => realPathOr(root)))
  if (!target || !allowed(target, resolvedRoots) || !/\.geojson$/i.test(target)) throw denied()
  const handle = await open(target, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(() => null)
  if (!handle) throw denied()
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > MAX_GEOJSON_BYTES) throw invalid('Use a regular GeoJSON file up to 8 MiB.')
    const buffer = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      signal?.throwIfAborted()
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== stat.size || (await handle.stat()).mtimeMs !== stat.mtimeMs) throw invalid('The GeoJSON changed while being read.')
    let data
    try { data = JSON.parse(buffer.subarray(0, offset).toString('utf8').replace(/^\uFEFF/, '')) }
    catch { throw invalid('Invalid GeoJSON.') }
    const features = data?.crs == null ? vectorFeatures(data) : null
    if (!features) throw invalid('Use RFC 7946 GeoJSON with WGS84 coordinates.')
    return { features, rowVersion: createHash('sha256').update(buffer.subarray(0, offset)).digest('hex').slice(0, 20) }
  } finally {
    await handle.close()
  }
}

export function createSelectTool({ bridge, allowedDirs, searchPlaces, listPlaces }, isEnabled) {
  return {
    name: 'earth_select',
    description: 'Find Digital Earth vector features by attribute, ID or bbox, or resolve place names using configured geocoders. Read-only. Use source="scene" or "places" to discover sources. Results are compact; request one ID with geometry=true for a small vector geometry.',
    parameters: PARAMETERS,
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec = {}) {
      const assertEnabled = () => {
        if (!isEnabled()) throw error('select_disabled', 'Earth select is disabled.', 'Enable it in Digital Earth settings and save.')
      }
      assertEnabled()
      exec.signal?.throwIfAborted()
      const request = normalize(args)
      const { source, limit, offset = 0 } = request
      let value
      if (source === 'places') {
        if (request.name || request.id || request.field || request.bbox || request.geometry) {
          throw invalid('Use a place provider alias to search for a name.')
        }
        const providers = await listPlaces()
        value = {
          source,
          truncated: providers.length - offset > limit,
          results: providers.slice(offset, offset + limit).map((item) => ({ ...item, name: item.name.slice(0, 96) })),
        }
      } else if (source === 'place' || source.startsWith('place:')) {
        if (!request.name || request.id || request.field || request.bbox || request.geometry || offset > 0) {
          throw invalid('Place sources support name search only.')
        }
        const provider = source === 'place' ? '' : source.slice(6)
        if (source !== 'place' && !/^[A-Za-z0-9_-]{1,40}$/.test(provider)) throw invalid('Invalid provider alias.')
        let found
        try { found = await searchPlaces({ query: request.name, provider, language: /\p{Script=Han}/u.test(request.name) ? 'zh' : 'en' }, exec.signal) }
        catch (cause) {
          exec.signal?.throwIfAborted()
          if (cause?.code === 'tiandituBlocked') {
            throw error('place_tianditu_blocked', 'The Tianditu security gateway blocked the request (HTTP 418).', 'Check the connection with Tianditu support or use another place provider.')
          }
          const reason = ['input', 'disabled', 'key', 'rate', 'denied', 'rejected'].includes(cause?.code) ? cause.code : 'provider'
          throw error('place_' + reason, 'Configured place lookup failed.', 'Check the provider alias, availability and credentials in Place Search settings.')
        }
        value = {
          source: 'place:' + found.provider,
          crs: 'OGC:CRS84',
          truncated: found.results.length > limit,
          results: found.results.slice(0, limit).map(({ name, detail, lon, lat, bbox, region }) => ({
            name: name.slice(0, 96), detail: detail?.slice(0, 128), center: lon == null ? undefined : [lon, lat],
            bbox: bbox ? [bbox.west, bbox.south, bbox.east, bbox.north] : undefined, region,
          })),
        }
      } else if (source === 'scene' || source.startsWith('layer:')) {
        if (source === 'scene' && (request.name || request.id || request.field || request.bbox || request.geometry)) {
          throw invalid('Scene lists vector layers; use a layer ID to filter features.')
        }
        const target = resolveSessionTarget(bridge, exec)
        if (!target) throw new Error(PANEL_CLOSED_MESSAGE)
        value = await bridge.run(target.sessionId, 'select_layer', request, SCENE_TIMEOUT_MS, exec.signal)
      } else {
        const { features, rowVersion } = await readVectorFile(source, allowedDirs, exec.signal)
        value = { source, crs: 'OGC:CRS84', ...queryVector(features, request, rowVersion) }
      }
      assertEnabled()
      exec.signal?.throwIfAborted()
      return scrubToken(value)
    },
  }
}
