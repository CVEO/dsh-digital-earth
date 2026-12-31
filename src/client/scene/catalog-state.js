import { restoredImageryId } from '../../shared/map-sources.js'
import { temporalSignature } from './raster-time.js'

/** A catalog owns new-scene defaults. Each viewer owns its active surface. */
export function surfaceSelection(settings) {
  return { imagery: settings?.imagery ?? null, terrain: settings?.terrain ?? null }
}

export function withSurface(config, selection) {
  if (!config) return config
  const chosen = {}
  for (const kind of ['imagery', 'terrain']) {
    const id = kind === 'imagery' ? restoredImageryId(selection?.imagery, config.imagery, config.settings.tiandituLabels) : selection?.terrain
    chosen[kind] = id === null || config[kind]?.some(source => source.id === id) ? id : config.settings[kind]
  }
  return { ...config, settings: { ...config.settings, ...chosen } }
}

/** Keep async catalog writes ordered without replacing choices made on the map while saving. */
export function createCatalogWriter({ base, scene, setScene, persist, onError }) {
  let queue = Promise.resolve()
  let generation = 0
  let lastSaved = null
  function display(config) {
    scene.current = config
    setScene(config)
  }
  return function commit(next, defaults, onSaved) {
    const previous = base.current?.config
    if (!previous) return Promise.resolve(false)
    lastSaved ??= previous
    const catalog = withSurface(next, defaults ?? previous.settings)
    base.current = { ...base.current, config: catalog }
    display(next)
    const revision = ++generation
    const result = queue.then(async () => {
      try {
        const saved = await persist(catalog)
        if (!saved) throw new Error('Catalog save unavailable')
        lastSaved = saved
        if (revision === generation) {
          base.current = { ...base.current, config: saved }
          display(withSurface(saved, scene.current.settings))
        }
        onSaved?.()
        return true
      } catch (error) {
        if (revision === generation) {
          base.current = { ...base.current, config: lastSaved }
          display(withSurface(lastSaved, scene.current.settings))
        }
        onError(error)
        return false
      }
    })
    queue = result
    return result
  }
}

/** Resolve the active layer in both catalogs, including any rendering-affecting changes. */
export function changedSurface(before, after, kind) {
  if (before.settings[kind] !== after.settings[kind]) return true
  const active = config => config[kind].find(source => source.id === config.settings[kind])
  return mapSourceChanged(active(before), active(after))
}

export function mapSourceChanged(a, b) {
  const fields = ['type', 'connectionId', 'assetId', 'url', 'requestWaterMask', 'requestVertexNormals',
    'layers', 'tilingScheme', 'maximumLevel', 'subdomains', 'reverseY', 'credit', 'creditUrl', 'approvalNumber', 'coordinateReference']
  return fields.some(key => String(a?.[key] ?? '') !== String(b?.[key] ?? '')) ||
    ['analysis', 'capture', 'report'].some(key => a?.usage?.[key] !== b?.usage?.[key]) ||
    temporalSignature(a) !== temporalSignature(b)
}

/** Changing defaults in Settings never changes a valid surface chosen in the current scene. */
export async function saveMapSettings(draft, { scene, commit, onClose, applyImagery, applyTerrain, setQuality, applyDepth, syncOverlays }) {
  const before = scene.current
  if (!before) return false
  // Merge resource-level defaults onto the latest live settings so instant
  // workspace preferences (theme, HUD, quality, etc.) are never overwritten by
  // an older dialog snapshot when saving Map Resources.
  const merged = {
    ...draft,
    settings: {
      ...before.settings,
      region: draft.settings.region,
      imagery: draft.settings.imagery,
      terrain: draft.settings.terrain,
      tiandituLabels: draft.settings.tiandituLabels,
    },
  }
  const setup = !before.settings.region && merged.settings.region && before.settings.imagery === 'natural-earth'
  const selection = setup ? { ...before.settings, imagery: merged.settings.imagery } : before.settings
  if (!await commit(withSurface(merged, selection), true, merged.settings)) return false
  const after = scene.current
  onClose()
  if (changedSurface(before, after, 'imagery') || before.settings.tiandituLabels !== after.settings.tiandituLabels) applyImagery(after.settings.imagery, false)
  if (changedSurface(before, after, 'terrain')) applyTerrain(after.settings.terrain, false)
  if (before.settings.quality !== after.settings.quality) setQuality(after.settings.quality)
  applyDepth()
  await syncOverlays?.(after.rasterOverlays ?? [])
  return true
}
