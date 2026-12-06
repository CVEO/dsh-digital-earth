import { captureSelectionFrame } from './selection-frame.js'
import { selectionContext } from './selection-context.js'

function roundCoord(value) {
  return Number.isFinite(value) ? Number(value.toFixed(5)) : '—'
}

export function compactBoundsText(ring, t) {
  if (!Array.isArray(ring) || ring.length === 0) return ''
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  let count = 0
  for (const point of ring) {
    if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue
    const [lon, lat] = point
    if (lon < west) west = lon
    if (lon > east) east = lon
    if (lat < south) south = lat
    if (lat > north) north = lat
    count += 1
  }
  if (count === 0) return ''
  const first = ring[0]
  const last = ring[ring.length - 1]
  const closed = ring.length > 1 && Array.isArray(first) && Array.isArray(last) && first[0] === last[0] && first[1] === last[1]
  const vertices = closed ? count - 1 : count
  const bbox = `${roundCoord(west)}, ${roundCoord(south)} → ${roundCoord(east)}, ${roundCoord(north)}`
  return vertices > 0 && typeof t === 'function' ? `${bbox} (${t('draft.vertices', { n: vertices })})` : bbox
}

export function describeScene(context, t) {
  const kindKeys = { view: 'draft.kind.view', screen: 'draft.kind.screen', objects: 'draft.kind.objects', point: 'draft.kind.point', building: 'draft.kind.building' }
  const heightLabel = context.height_reference === 'scene_surface' ? t('selection.modelElevation')
    : ['source_native', 'orthometric'].includes(context.height_reference) ? t('selection.terrainElevation') : t('selection.kpiElevation')
  const lines = [t('draft.context') + ' · ' + t(kindKeys[context.kind] ?? 'draft.kind.region')]
  if (context.kind === 'building') {
    if (context.name) lines.push(t('draft.buildingName') + ' ' + context.name)
    if (context.address) lines.push(t('draft.address') + ' ' + context.address)
    if (Number.isFinite(context.levels)) lines.push(t('draft.levels') + ' ' + context.levels + 'F')
    if (Number.isFinite(context.building_height_m)) lines.push(t('selection.kpiHeight') + ' ≈ ' + Math.round(context.building_height_m) + ' m')
    if (Number.isFinite(context.surface_height_m)) lines.push(heightLabel + ' ≈ ' + Math.round(context.surface_height_m) + ' m')
    if (Number.isFinite(context.lon) && Number.isFinite(context.lat)) lines.push(t('selection.coordinates') + ' ' + [roundCoord(context.lon), roundCoord(context.lat)].join(', '))
  }
  if (context.captured_at) lines.push(t('draft.time') + ' ' + context.captured_at)
  const camera = context.camera
  if (Number.isFinite(camera?.lon) && Number.isFinite(camera.lat)) {
    lines.push(t('draft.camera') + ' ' + [roundCoord(camera.lon), roundCoord(camera.lat), Number.isFinite(camera.height_m) ? Math.round(camera.height_m) + ' m' : '—'].join(', ')
      + ' (' + [camera.heading_deg, camera.pitch_deg, camera.roll_deg].map(angle => Number.isFinite(angle) ? Math.round(angle) + '°' : '—').join(' / ') + ')')
  }
  if (context.visible_layers?.length) lines.push(t('draft.layers') + ' ' + context.visible_layers.join(', '))
  if (context.kind === 'point') lines.push(t('selection.coordinates') + ' ' + [roundCoord(context.lon), roundCoord(context.lat)].join(', ')
    + (Number.isFinite(context.height_m) ? ' · ' + (context.height_source || context.height_reference === 'scene_surface' ? heightLabel : t('draft.ellipsoidHeight')) + ' ' + context.height_m + ' m' : ''))
  if (context.coordinate_source === 'camera_ellipsoid') lines.push(t('selection.ellipsoidHint'))
  if (context.kind === 'point' && context.name) lines.push(context.name)
  if (context.nearby_name) lines.push(t('selection.nearby', { name: context.nearby_name }))
  if (context.kind === 'point' && context.address) lines.push(t('draft.address') + ' ' + context.address)
  if (context.height_source) lines.push(context.height_source)
  if (context.source_layer) lines.push(t('draft.layers') + ' ' + context.source_layer)
  if (Number.isFinite(context.above_neighbor_min_m)) lines.push(t('selection.kpiHeight') + ' ' + context.above_neighbor_min_m + ' m')
  if (Number.isFinite(context.above_neighbor_median_m)) lines.push(t('selection.kpiRelief') + ' ' + context.above_neighbor_median_m + ' m')
  if (context.overlays?.length) lines.push(t('draft.kind.objects') + ' ' + context.overlays.map(row => row.label || row.id).join(', '))
  if (Number.isFinite(context.area_m2_approx)) lines.push(t('selection.area') + ' ≈ ' + Math.round(context.area_m2_approx) + ' m²')
  if (Number.isFinite(context.perimeter_m_approx)) lines.push(t('selection.perimeter') + ' ≈ ' + Math.round(context.perimeter_m_approx) + ' m')
  if (context.ring?.length) {
    const summary = compactBoundsText(context.ring, t)
    if (summary) lines.push(t('draft.bounds') + ' ' + summary)
  }
  return lines.join('\n')
}

export function createAskAgent({ getViewer, getLayers, getSession, onPreview, t, showToast }) {
  const stage = async selection => {
    const frame = selection?.frame ?? captureSelectionFrame(getViewer?.())
    if (!frame?.image && selection?.kind === 'screen') { showToast(t('draft.retake')); return }
    const context = selection ? selectionContext(selection) : { kind: 'view' }
    context.captured_at = frame?.captured_at ?? selection?.created_at ?? new Date().toISOString()
    context.camera = frame?.camera
    context.visible_layers = selection?.frame?.layers ?? getLayers?.()
    const session = getSession()
    const draft = { session, text: describeScene(context, t), image: frame?.image }
    onPreview(draft)
  }
  return { askAgent: () => stage(null), askSelection: stage }
}
