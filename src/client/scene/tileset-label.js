/**
 * scene/tileset-label.js — distinguishable 3D Tiles layer names and full-source tooltips.
 *
 * Most 3D Tiles datasets end in `tileset.json` (or live under generic folders
 * like `tiles/`, `3dtiles/`, `output/`). Naming layers from just the filename
 * makes multiple loaded datasets indistinguishable, so we:
 *   1. strip generic manifest filenames (`tileset.json`, `root.json`) and use
 *      the meaningful parent folder(s) or host[:port];
 *   2. expand path context (or add a numeric suffix on identical reloads) when
 *      another loaded layer already uses the same name;
 *   3. expose the credential-redacted full URL or local file path on synced
 *      layer rows so both the row tooltip and LayerProperties show the exact
 *      source location.
 */
import { redactSourceUrl } from '../../shared/source-url.js'

const GENERIC_MANIFEST = /^(?:tileset|root)\.json$/i
const WINDOWS_DRIVE = /^[a-zA-Z]:$/

// Folder names that appear across unrelated datasets; include one parent level
// (or host) immediately so the first layer is already identifiable.
const GENERIC_FOLDERS = new Set([
  'tiles',
  '3dtiles',
  '3d-tiles',
  '3d_tiles',
  'tileset',
  'tilesets',
  'data',
  'output',
  'outputs',
  'export',
  'exports',
  'dist',
  'build',
  'model',
  'models',
  'scene',
  'scenes',
  'cesium',
  'mesh',
  'splat',
  'splats',
  '3dgs',
  'b3dm',
  'pnts',
  'i3dm',
  'cmpt',
  'v1',
  'v2',
  'v3',
  'latest',
  'release',
  'public',
  'static',
  'assets',
])

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** Extract path segments + optional host/drive from a layer's source or URL. */
function extractLocationParts(url, source) {
  if (source?.kind === 'local' && typeof source.path === 'string' && source.path.trim() !== '') {
    const raw = source.path.trim().split(/[\\/]+/).filter(Boolean)
    const drive = raw.length > 1 && WINDOWS_DRIVE.test(raw[0]) ? raw[0] : ''
    const segments = drive ? raw.slice(1) : raw
    if (segments.length > 1 && GENERIC_MANIFEST.test(segments[segments.length - 1])) {
      segments.pop()
    }
    return { host: '', drive, segments }
  }

  const rawUrl = (source?.kind === 'remote' && typeof source.url === 'string' && source.url.trim())
    || (typeof url === 'string' ? url.trim() : '')
  if (!rawUrl) return { host: '', drive: '', segments: [] }

  const redacted = redactSourceUrl(rawUrl)
  if (/^https?:\/\//i.test(redacted)) {
    try {
      const parsed = new URL(redacted)
      const segments = parsed.pathname.split('/').filter(Boolean).map(safeDecode)
      if (segments.length > 0 && GENERIC_MANIFEST.test(segments[segments.length - 1])) {
        segments.pop()
      }
      return { host: parsed.host, drive: '', segments }
    } catch {
      // Fall through to generic path splitting.
    }
  }

  const cleanPath = redacted.split(/[?#]/, 1)[0]
  const segments = cleanPath.split(/[\\/]+/).filter(Boolean).map(safeDecode)
  if (segments.length > 1 && GENERIC_MANIFEST.test(segments[segments.length - 1])) {
    segments.pop()
  }
  return { host: '', drive: '', segments }
}

/** Ordered candidate names from concise to fully qualified. */
function buildLabelCandidates({ host, drive, segments }) {
  const candidates = []
  const push = (value) => {
    if (value && !candidates.includes(value)) candidates.push(value)
  }

  if (segments.length === 0) {
    push(host)
    return candidates
  }

  const tail = segments[segments.length - 1]
  const isGenericTail = GENERIC_FOLDERS.has(tail.toLowerCase())

  if (isGenericTail && segments.length === 1 && host) {
    push(`${host}/${tail}`)
  }

  const startDepth = isGenericTail && segments.length >= 2 ? 2 : 1
  for (let depth = startDepth; depth <= segments.length; depth += 1) {
    push(segments.slice(-depth).join('/'))
  }

  if (host) {
    for (let depth = 1; depth <= segments.length; depth += 1) {
      push(`${host}/${segments.slice(-depth).join('/')}`)
    }
  }

  if (drive) {
    push(`${drive}/${segments.join('/')}`)
  }

  return candidates
}

/**
 * Derive a readable, collision-free display name for a 3D Tiles layer.
 *
 * Explicit caller-provided names (e.g. Cesium ion asset names or Agent `name`)
 * are preserved unless empty or a bare generic manifest (`tileset.json`).
 */
export function deriveTilesetLabel({ url = '', name = '', source = null, existingLayers = [] } = {}) {
  const explicit = typeof name === 'string' ? name.trim() : ''
  if (explicit !== '' && !GENERIC_MANIFEST.test(explicit)) {
    return explicit
  }

  const candidates = buildLabelCandidates(extractLocationParts(url, source))
  if (candidates.length === 0) {
    return explicit || 'tileset.json'
  }

  const used = new Set(
    (Array.isArray(existingLayers) ? existingLayers : [])
      .map((entry) => (typeof entry === 'string' ? entry : entry?.name))
      .filter((entry) => typeof entry === 'string' && entry !== ''),
  )

  for (const candidate of candidates) {
    if (!used.has(candidate)) return candidate
  }

  const base = candidates[0]
  let index = 2
  while (used.has(`${base} (${index})`)) index += 1
  return `${base} (${index})`
}

/**
 * Resolve the credential-redacted source location carried onto synced layer
 * rows (used by both the row tooltip and LayerProperties).
 */
export function layerSourceLocation(layer) {
  if (layer?.source?.kind === 'local' && typeof layer.source.path === 'string' && layer.source.path.trim() !== '') {
    return { path: layer.source.path.trim(), url: '' }
  }
  const rawUrl = (layer?.source?.kind === 'remote' && typeof layer.source.url === 'string' && layer.source.url.trim())
    || (typeof layer?.url === 'string' ? layer.url.trim() : '')
  return { path: '', url: rawUrl ? redactSourceUrl(rawUrl) : '' }
}

/** Multi-line tooltip for a 3D content row: headline (+ shader summary) + full URL/path. */
export function formatLayerTooltip(layer, summary = '') {
  const name = typeof layer?.name === 'string' ? layer.name : ''
  const headline = summary ? `${name} — ${summary}` : name
  const location = (typeof layer?.path === 'string' && layer.path)
    || (typeof layer?.url === 'string' && layer.url)
    || ''
  if (!location || location === name) return headline
  return headline ? `${headline}\n${location}` : location
}
