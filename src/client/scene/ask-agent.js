import { service } from '../runtime.js'
import { captureSelectionFrame } from './selection-frame.js'
import { selectionContext } from './selection-context.js'

// A standalone map has no conversation owner. The user claims its staged view
// in the destination composer. Scoped file fallbacks are visible only there.
const staged = new Map()
const subscribers = new Set()
export const pendingScene = id => staged.get(id) ?? staged.get(null) ?? null
export const subscribePendingScene = fn => { subscribers.add(fn); return () => subscribers.delete(fn) }
export function setPendingScene(value) {
  if (value) staged.set(value.session ?? null, value)
  else staged.clear()
  for (const notify of subscribers) notify()
}
export function dismissScene(draft) {
  const id = draft.session ?? null
  if (staged.get(id) !== draft) return
  staged.delete(id)
  for (const notify of subscribers) notify()
}

function composerFor(id) {
  const scope = service('sessions')?.scope?.(id)
  return scope?.get?.('conversation')?.input?.for(scope)
}

function pngBlob(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onerror = () => reject(new Error('decode'))
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        canvas.getContext('2d').drawImage(image, 0, 0)
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('encode')), 'image/png')
      } catch (error) { reject(error) }
    }
    image.src = dataUrl
  })
}

function copyImage(image) {
  // Start clipboard.write during the initiating gesture; decoding may finish later.
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob(image) })])
}

export async function addSceneToComposer(draft, id, t, {
  resolveInput = composerFor, copy = copyImage, notify = () => {},
} = {}) {
  if (!id || (draft.session && draft.session !== id)) return false
  const input = resolveInput(id)
  if (!input?.insertQuote?.(draft.text)) { notify(t('draft.blocked')); return false }
  dismissScene(draft)
  input.focus()
  if (!draft.image) { notify(t('draft.textOnly')); return true }
  try {
    await copy(draft.image)
    input.notify('info', t('draft.paste'))
  } catch {
    setPendingScene({ ...draft, session: id, download: true })
    input.notify('info', t('draft.manual'))
  }
  return true
}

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
  const lines = [t('draft.context') + ' · ' + t(kindKeys[context.kind] ?? 'draft.kind.region')]
  if (context.kind === 'building') {
    if (context.name) lines.push(t('draft.buildingName') + ' ' + context.name)
    if (context.address) lines.push(t('draft.address') + ' ' + context.address)
    if (Number.isFinite(context.levels)) lines.push(t('draft.levels') + ' ' + context.levels + 'F')
    if (Number.isFinite(context.building_height_m)) lines.push(t('selection.kpiHeight') + ' ≈ ' + Math.round(context.building_height_m) + ' m')
    if (Number.isFinite(context.surface_height_m)) lines.push(t('selection.kpiElevation') + ' ≈ ' + Math.round(context.surface_height_m) + ' m')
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
    + (Number.isFinite(context.height_m) ? ' · ' + t('draft.ellipsoidHeight') + ' ' + context.height_m + ' m' : ''))
  if (context.overlays?.length) lines.push(t('draft.kind.objects') + ' ' + context.overlays.map(row => row.label || row.id).join(', '))
  if (Number.isFinite(context.area_m2_approx)) lines.push(t('selection.area') + ' ≈ ' + Math.round(context.area_m2_approx) + ' m²')
  if (Number.isFinite(context.perimeter_m_approx)) lines.push(t('selection.perimeter') + ' ≈ ' + Math.round(context.perimeter_m_approx) + ' m')
  if (context.ring?.length) {
    const summary = compactBoundsText(context.ring, t)
    if (summary) lines.push(t('draft.bounds') + ' ' + summary)
  }
  return lines.join('\n')
}

export function createAskAgent({ getViewer, getLayers, getSession, openConversation, t, showToast }) {
  const stage = async selection => {
    const frame = selection?.frame ?? captureSelectionFrame(getViewer?.())
    if (!frame?.image && selection?.kind === 'screen') { showToast(t('draft.retake')); return }
    const context = selection ? selectionContext(selection) : { kind: 'view' }
    context.captured_at = frame?.captured_at ?? selection?.created_at ?? new Date().toISOString()
    context.camera = frame?.camera
    context.visible_layers = selection?.frame?.layers ?? getLayers?.()
    const session = getSession()
    const draft = { session, text: describeScene(context, t), image: frame?.image }
    const revealConversation = () => {
      const doc = globalThis.document
      if (doc?.fullscreenElement?.contains?.(getViewer?.()?.canvas)) void doc.exitFullscreen?.().catch(() => {})
      openConversation?.()
    }
    if (!session) {
      setPendingScene(draft)
      revealConversation()
      showToast(t('draft.choose'))
      return
    }
    try {
      revealConversation()
      const transfer = addSceneToComposer(draft, session, t, { notify: showToast })
      await transfer
    }
    catch { showToast(t('draft.blocked')) }
  }
  return { askAgent: () => stage(null), askSelection: stage }
}
