import {meshImages} from './mesh-images.js'
import { collectInput, groundAt, observeProjection } from './map-input.js'
import { allowsRasterOutput } from './raster-usage.js'
import { imageSources } from './image-sources.js'
import React from 'react'
import { captureOrtho } from './ortho-capture.js'
import { createImageFrame } from './image-frame.js'
import { createVectorPreview } from './vector-preview.js'
import { createWorkLayers } from './work-layers.js'
import { publicationApi } from './publications.js'
import { createVectorLayerSync } from './vector-layer-sync.js'
import { getSelectionTool, peekSelection, subscribeSelection } from './selection-tools.js'
import { runSurfaceAction } from './extension-registry.js'

const commands = new Map()
const surfaces = new Map()
export function registerCommand({ id, run, timeoutMs }) {
  if (!id || typeof run !== 'function' || commands.has(id)) throw Error('invalid_extension_command')
  const entry = { run, timeoutMs: Math.min(240000, Math.max(1000, Number(timeoutMs) || 45000)) }
  commands.set(id, entry)
  return () => { if (commands.get(id) === entry) commands.delete(id) }
}
export const commandBudget = id => commands.get(id)?.timeoutMs ?? 45000
export function dispatchExtension(id, args, options) {
  const entry = commands.get(args.id)
  return entry ? entry.run(id, args.command, options) : runSurfaceAction(id, args, options)
}

export function useMapWorkspace(id, deps) {
  const ref = React.useRef(deps)
  ref.current = deps
  React.useEffect(() => {
    const record = { ref, busy: false, work:createWorkLayers(id, deps.sessionId, ref), publications:new Set() }
    surfaces.set(id, record)
    return () => {
      if (surfaces.get(id) === record) surfaces.delete(id)
      record.work.dispose()
      record.publications.clear()
    }
  }, [id, deps.sessionId])
  React.useEffect(() => {
    for (const fn of surfaces.get(id)?.publications ?? []) fn()
  }, [id, deps.sessionId, deps.publicationsReady, deps.overlayRev])
}

// All engine objects stay on this side of the extension boundary.
export function openMapWorkspace(id, sessionId, owner) {
  const record = surfaces.get(id)
  if (!record || !owner || record.ref.current.sessionId !== sessionId) throw Error('surface_unavailable')
  return createMapWorkspace(record,owner,()=>surfaces.get(id) === record && record.ref.current.sessionId === sessionId)
}

export function createMapWorkspace(record,owner,alive) {
  const current = () => {
    if (!alive()) throw Error('surface_closed')
    return record.ref.current
  }
  const view = () => current().viewerRef.current
  const engine = () => current().cesiumRef.current
  const meshes=meshImages(view,engine,()=>current().layersRef?.current||[],()=>current().sourcesRef?.current?.analysisMeshes||[])
  const layer = (kind, origin) => createVectorLayerSync({
    owner: owner + '/' + kind, getViewer: view, getState: () => current().state.current,
    draw: (data, style, label) => current().drawAgentOverlay(engine(), view(), data, style, label, origin),
    onChanged: () => current().onChanged(), t: current().t,
  })
  const draft = createVectorPreview()
  const boundary = createVectorPreview()
  const frame = createImageFrame()
  const saved = layer('saved','user'), temporary = layer('temporary','agent')
  const selection = () => getSelectionTool(view(), {
    getCesium: engine, t: current().t, showToast: current().showToast, onActivate: current().onActivate,
  })
  const areaIds = new WeakMap()
  let serial = 0
  function areas() {
    const rows = []
    for (const command of current().state.current.drawCommands ?? []) {
      for (const feature of command?.geojson?.features ?? []) {
        if (!['Polygon','MultiPolygon'].includes(feature.geometry?.type)) continue
        if (!areaIds.has(feature)) areaIds.set(feature, String(++serial))
        rows.push({ feature, id:areaIds.get(feature), name:String(feature.properties?.name || command.caption || '').slice(0,96) })
      }
    }
    return rows
  }
  let drawing = false
  const workspace = {
    ...imageSources(view,engine,meshes),
    canAnalyzeView: () => !meshes.restricted() && allowsRasterOutput(view(),'analysis'),
    collectInput(options) {
      current().onActivate?.()
      return collectInput(view(),engine(),options)
    },
    groundAt: (x,y) => groundAt(view(),engine(),x,y),
    observeProjection: (points,update) => observeProjection(view(),engine(),points,update),
    showToast: message => current().showToast?.(message),
    ready: () => !!view() && !!engine(),
    async capture(options) {
      if(meshes.restricted())throw Error('restricted_source')
      if (record.busy) throw Object.assign(Error('busy'), {code:'busy'})
      record.busy = true
      try {
        const image = await captureOrtho({ ...options, viewer: view(), Cesium: engine() })
        return {...image, restore() { try { image.restore() } finally { record.busy = false } }}
      } catch (error) { record.busy = false; throw error }
    },
    onMove: fn => view()?.camera?.moveEnd?.addEventListener(fn),
    listAreas: () => areas().map(({id,name}) => ({id,name})),
    readArea(id) {
      const feature=areas().find(row=>row.id===id)?.feature
      if (!feature) throw Error('source_changed')
      return structuredClone({type:feature.geometry.type, coordinates:feature.geometry.coordinates})
    },
    getSelection: () => peekSelection(view()),
    subscribe: fn => subscribeSelection(view(), event => { drawing = false; fn(event) }),
    start: mode => (drawing = selection().start(mode) !== false),
    cancel() { if (drawing) { drawing = false; selection().cancel() } },
    clear: () => selection().clear(),
    showPreview: opts => frame.showPreview(view(),engine(),opts),
    showActive: (...args) => frame.showActive(view(),engine(),...args),
    clearFrame: () => frame.clear(),
    preview: (features, selected) => draft.showAll(view(),engine(),features,selected),
    clearPreview: () => draft.clear(),
    previewBoundary(geometry) {
      if (!geometry) return boundary.clear()
      const rings = geometry.type==='Polygon' ? geometry.coordinates : geometry.coordinates.flat()
      boundary.showAll(view(),engine(),rings.map(coordinates=>({
        geometry:{type:'LineString',coordinates}, properties:{color:'#38bdf8'},
      })))
      return () => boundary.clear()
    },
    onPreviewPick(fn) {
      // A restored tool can mount before Cesium has created its viewer.
      let offDraft
      const attach = viewer => {
        if (viewer) offDraft = draft.onPick(viewer,fn)
      }
      const stop = view() ? attach(view()) : current().subscribeViewerReady?.(attach)
      const offWork = work.onPick(fn)
      return () => { stop?.(); offDraft?.(); offWork() }
    },
    startPreviewBox(fn) {
      const cesium = engine()
      return selection().startMarquee(rect => fn(rect ?
        [...new Set([...draft.inBox(cesium, rect), ...work.inBox(cesium, rect)])] : null))
    },
    commit: saved.sync,
    ...publicationApi(owner, current, layer),
    onPublicationsChanged(fn) {
      current()
      const listeners = record.publications ??= new Set()
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    temporary: temporary.sync,
    removeTemporary: temporary.clear,
    focus(lon,lat,height,duration) {
      const C = engine(), viewer = view()
      const pos = C.Cartographic.fromDegrees?.(lon,lat) ?? {longitude:lon*Math.PI/180,latitude:lat*Math.PI/180}
      let ground = viewer.scene?.globe?.getHeight?.(pos) || 0
      try { ground = Math.max(ground,viewer.scene?.sampleHeight?.(pos) || 0) } catch { /* unavailable depth */ }
      viewer.camera.flyTo({destination:C.Cartesian3.fromDegrees(lon,lat,ground+height),
        orientation:{heading:0,pitch:-Math.PI/2,roll:0},duration})
    },
  }
  record.work ??= createWorkLayers(record, record.ref.current.sessionId, record.ref)
  const work = record.work.connect(owner, workspace.focus, alive)
  const { setWorkLayers, clearWorkLayers, workLayerStats, onWorkLayersChanged } = work
  return { ...workspace, setWorkLayers, clearWorkLayers, workLayerStats, onWorkLayersChanged }
}
