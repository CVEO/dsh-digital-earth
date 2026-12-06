import { terrainSource } from './terrain-source.js'
import { surfaceReadAt } from './content-use.js'
/**
 * scene/selection-controller.js — the viewer-side half of "指认" (v1.7 P0).
 *
 * Reads what is actually under a pixel (3D Tiles feature / tileset / entity),
 * samples the surface on a ring of neighbours through the shared HeightService,
 * then hands ui/selection-overlay.js a plain card object. No React state and no
 * tool contract here: the panel owns the UI, and the Agent still only has the
 * frozen scene tools.
 */
import { createHeightService } from '../analysis/height-service.js'
import { pickSurfaceLocation } from './pick-surface.js'
import { postEvidence } from './evidence-export.js'
import { cameraView } from './motion.js'
import { SELECTION_MAX_PROPERTIES, buildSelectionCard, pointEvidence, selectionOffsets } from './selection.js'
import { createSelectionHighlight } from './selection-highlight.js'
import { estimateBuildingFootprint, samplePolygonRoofRange } from './building-footprint.js'

/** Format one batch-table value for the card (bounded, string-only). */
function formatProperty(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.slice(0, 160)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value).slice(0, 160)
  } catch {
    return String(value).slice(0, 160)
  }
}

/**
 * @param {object} deps
 * @param {Function} deps.getViewer () => Cesium.Viewer
 * @param {Function} deps.getCesium () => Cesium namespace
 * @param {Function} deps.getLayers () => loaded 3D Tiles layer list
 * @param {Function} deps.getMeta   () => host meta (version + exportUrl)
 */
export function createSelectionController({ getViewer, getCesium, getLayers, getMeta } = {}) {
  const highlight = createSelectionHighlight({ getViewer, getCesium })
  let pickedPoint = null
  function getPointEvidence() {
    if (!pickedPoint?.isValid()) return null
    const { card, place } = pickedPoint
    return { kind: 'point', lon: card.point.lon, lat: card.point.lat, ...pointEvidence(card, place) }
  }
  function updatePointCard(card) {
    if (card && pickedPoint?.card.id === card.id) pickedPoint.card = card
  }
  function previewOutline(ring) {
    if (pickedPoint?.isValid() && ring?.length >= 4) {
      highlight.apply({footprintRing:ring,roofHeightM:pickedPoint.card.point.surface_height_m})
    }
  }
  function setPointPlace(id, place) {
    if (pickedPoint?.card.id === id) pickedPoint.place = place
  }
  function clearHighlight() {
    pickedPoint = null
    highlight.clear()
  }
  /** Map a picked Cesium primitive back to the layer the panel loaded. */
  function findLayer(tileset) {
    const list = typeof getLayers === 'function' ? getLayers() : []
    return (Array.isArray(list) ? list : []).find((layer) => layer && layer.tileset === tileset) ?? null
  }

  /** Extract PropertyBag attributes from a picked GeoJSON/CZML Entity safely. */
  function readEntityProperties(entity, currentTime) {
    const bag = entity?.properties
    const names = Array.isArray(bag?.propertyNames) ? bag.propertyNames : []
    const properties = []
    for (const rawName of names) {
      if (properties.length >= SELECTION_MAX_PROPERTIES) break
      try {
        const prop = bag[rawName]
        const rawValue = typeof prop?.getValue === 'function' ? prop.getValue(currentTime) : prop
        const text = formatProperty(rawValue)
        if (text !== '') properties.push({ name: String(rawName), value: text })
      } catch {
        /* ignore dynamic properties that throw without a valid clock time */
      }
    }
    return properties
  }

  /** Classify a pick without assuming any feature metadata exists. */
  function classifyPick(picked, Cesium) {
    const currentTime = getViewer?.()?.clock?.currentTime
    if (picked === undefined || picked === null) return { kind: 'scene', tileset: null, properties: [] }
    if (typeof Cesium?.Cesium3DTileFeature === 'function' && picked instanceof Cesium.Cesium3DTileFeature) {
      const properties = []
      try {
        for (const id of picked.getPropertyIds()) {
          if (properties.length >= SELECTION_MAX_PROPERTIES) break
          properties.push({ name: String(id), value: formatProperty(picked.getProperty(id)) })
        }
      } catch {
        /* a feature without a usable batch table still has geometry */
      }
      const featureId = typeof picked.featureId === 'number' && Number.isFinite(picked.featureId) ? picked.featureId : null
      return { kind: 'tile_feature', featureId, feature: picked, tileset: picked.primitive ?? picked.tileset ?? null, properties }
    }
    const primitive = picked?.primitive ?? picked
    if (typeof Cesium?.Cesium3DTileset === 'function' && primitive instanceof Cesium.Cesium3DTileset) {
      return { kind: 'tileset', tileset: primitive, properties: [] }
    }
    if (picked?.id && typeof Cesium?.Entity === 'function' && picked.id instanceof Cesium.Entity) {
      return {
        kind: 'entity',
        name: String(picked.id.name ?? ''),
        properties: readEntityProperties(picked.id, currentTime),
      }
    }
    return { kind: 'scene', tileset: null, properties: [] }
  }

  /** Current camera as a plain view object (used by the evidence pack). */
  function currentView() {
    return cameraView(getViewer(), getCesium())
  }

  /**
   * Identify the object at a screen position.
   * Resolves `{ card, anchor }`; rejects with `no_surface` / `not_ready` when the
   * pixel has no usable surface under it.
   */
  async function identifyAt(position, { signal } = {}) {
    const viewer = getViewer()
    const Cesium = getCesium()
    if (!viewer || !Cesium) throw new Error('not_ready')
    const read = surfaceReadAt(viewer, position)
    const picked = pickSurfaceLocation(viewer, position, true, read)
    const anchor = picked?.position
    const carto = anchor ? Cesium.Cartographic.fromCartesian(anchor) : null
    if (!carto) throw new Error('no_surface')
    const lon = Cesium.Math.toDegrees(carto.longitude)
    const lat = Cesium.Math.toDegrees(carto.latitude)
    const resolved = classifyPick(read.hit, Cesium)
    const layer = read.layer ?? findLayer(resolved.tileset)
    const identity = {
      kind: resolved.kind,
      ...(resolved.featureId != null ? { featureId: resolved.featureId } : {}),
      name: resolved.name ?? null,
      properties: resolved.properties ?? [],
    }
    // Ring sampling: 8 bearings × 3 radii. Use already-loaded GPU geometry
    // (`detailed: false`) in one batch so single-click identify resolves in
    // milliseconds instead of serialising 24 async most-detailed tile streams.
    const heightService = createHeightService({ Cesium, viewer, layer })
    const terrain = picked.source === 'globe' ? viewer.scene?.globe?.terrainProvider : null
    let native = terrain?.sampleLoadedTerrain?.(carto)
    if (native?.status === 'pending') {
      await heightService.sampleMany([carto], { mode: 'terrain', signal })
      native = terrain.sampleLoadedTerrain(carto)
    }
    const provenance = terrainSource(terrain)
    const offsets = selectionOffsets({ lon, lat })
    if (signal?.aborted) throw new Error('cancelled')
    const probes = offsets.map((offset) => new Cesium.Cartographic(Cesium.Math.toRadians(offset.lon), Cesium.Math.toRadians(offset.lat)))
    let sampledValues = []
    try {
      const sampled = await heightService.sampleMany(probes, { mode: terrain ? 'terrain' : 'surface', detailed: false, signal })
      sampledValues = Array.isArray(sampled?.values) ? sampled.values : []
    } catch {
      sampledValues = []
    }
    const samples = offsets.map((offset, index) => {
      const sample = sampledValues[index] ?? null
      return {
        distance_m: offset.distance_m,
        bearing_deg: offset.bearing_deg,
        height_m: sample && typeof sample.height === 'number' ? sample.height : null,
        source: sample?.source ?? 'none',
      }
    })
    const isValid = () => getViewer() === viewer && (!terrain || terrain === viewer.scene?.globe?.terrainProvider) && (!layer ||
      ((getLayers?.() ?? []).includes(layer) && layer.visible !== false && layer.tileset?.show !== false))
    if (signal?.aborted || !isValid()) {
      highlight.clear()
      throw new Error('cancelled')
    }
    const card = buildSelectionCard({
      point: { lon, lat, surface_height_m: native ? native.height : carto.height,
        ...(provenance && { height_reference: provenance.reference, height_source: provenance.name }),
        ...(picked.source === 'scene_object' && { height_reference: 'scene_surface' }),
        ...(native && { height_status: native.status, height_level: native.level }),
      },
      layer,
      identity,
      samples,
    })
    if (resolved.kind === 'tile_feature' && (String(layer?.source?.assetId) === '96188' || /^https:\/\/ion\.cesium\.com\/assets\/96188(?:#|$)/.test(layer?.url))) card.objectType = 'building'
    if (resolved.kind === 'entity') {
      const time = viewer.clock?.currentTime
      const entity = read.hit.id
      const hierarchy = entity.polygon?.hierarchy?.getValue(time)
      const positions = hierarchy?.positions ?? entity.polyline?.positions?.getValue(time)
      if (Array.isArray(positions) && positions.length >= 2) {
        const path = positions.map(p => Cesium.Cartographic.fromCartesian(p)).map(p => [Cesium.Math.toDegrees(p.longitude),Cesium.Math.toDegrees(p.latitude)])
        if (hierarchy && !hierarchy.holes?.length) card.boundary=[...path,path[0]]
        else if (!hierarchy) card.path=path
      }
    }
    highlight.apply({ picked: resolved.feature, anchor })
    pickedPoint = { card, place: null, isValid }
    return { card, anchor, isValid }
  }

  async function modelOutline(card, signal) {
    const layer = getLayers?.()?.find(item => item.id === card.layer?.id)
    const roofHeightM = card.point.surface_height_m
    if (!layer || !Number.isFinite(roofHeightM)) return null
    const Cesium = getCesium()
    const heightService = createHeightService({viewer:getViewer(), Cesium, layer})
    const properties = card.identity?.properties ?? []
    const taggedHeight = Number(properties.find(p => ['height','cesium#estimatedHeight'].includes(p.name))?.value)
    const relief = Number.isFinite(card.sampling?.min) ? roofHeightM - card.sampling.min : 0
    const objectHeightM = relief >= 4 ? relief : taggedHeight
    const result = await estimateBuildingFootprint({
      Cesium, heightService, lon:card.point.lon, lat:card.point.lat, roofHeightM, objectHeightM, signal,
    })
    return result?.ring ?? null
  }

  async function applyFootprintAt({ card, anchor, footprintRing, signal } = {}) {
    const viewer = getViewer()
    const Cesium = getCesium()
    if (!viewer || !Cesium || !Array.isArray(footprintRing) || footprintRing.length < 4) return null
    const layer = card?.layer?.id ? (getLayers?.() ?? []).find((entry) => entry?.id === card.layer.id) ?? null : null
    const heightService = createHeightService({ Cesium, viewer, layer })
    const fallbackRoof = card?.point?.surface_height_m ?? null
    const fallbackGround = card?.sampling?.min ?? null
    const range = await samplePolygonRoofRange({
      Cesium,
      heightService,
      ring: footprintRing,
      fallbackRoofM: fallbackRoof,
      fallbackGroundM: fallbackGround,
      signal,
    })
    if (signal?.aborted || getViewer() !== viewer) return null
    highlight.apply({
      anchor,
      footprintRing,
      roofHeightM: range.roofHeightM,
      groundHeightM: range.groundHeightM,
    })
    return {
      footprintRing,
      roofHeightM: range.roofHeightM,
      groundHeightM: range.groundHeightM,
    }
  }

  /**
   * Write the evidence pack next to a clean PNG. The host route is page-only: the
   * page supplies the token-bearing URL and the card JSON; the host never lets
   * the page choose an arbitrary destination.
   */
  async function exportEvidence(card, snapshot = null) {
    const meta = typeof getMeta === 'function' ? getMeta() : null
    if (pickedPoint?.card.id !== card?.id || !pickedPoint?.isValid()) throw new Error('no_surface')
    return postEvidence({
      card: { ...card, evidence: pointEvidence(card, pickedPoint?.card.id === card.id ? pickedPoint.place : null) },
      view: currentView(),
      pluginVersion: meta?.version ?? null,
      exportUrl: meta?.exportUrl ?? null,
      snapshot,
    })
  }

  async function reverseGeocodeAt({ lon, lat, heightM = null, names, footprints, signal } = {}) {
    const meta = typeof getMeta === 'function' ? getMeta() : null
    if (!meta?.placesUrl || !Number.isFinite(lon) || !Number.isFinite(lat)) return null
    const langTag = String(globalThis.document?.documentElement?.lang || globalThis.navigator?.language || '').toLowerCase()
    const language = langTag.startsWith('zh') ? 'zh' : 'en'
    const response = await fetch(meta.placesUrl, {
      method: 'POST',
      signal,
      credentials: 'same-origin',
      headers: { 'x-dsh-panel': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'reverse', lon, lat, names, footprints, ...(Number.isFinite(heightM) ? { heightM } : {}), language }),
    })
    const data = await response.json()
    if (!response.ok) throw Object.assign(new Error(data?.error || 'provider'), { code: data?.error })
    return data?.place ?? null
  }

  return { identifyAt, modelOutline, previewOutline, updatePointCard, applyFootprintAt, reverseGeocodeAt, exportEvidence, clearHighlight, getPointEvidence, setPointPlace, currentView, getViewer, getCesium, getLayers, getMeta }
}
