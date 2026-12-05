/**
 * ui/parse-controller.js — state machine behind the 2D extraction workbench.
 *
 * One panel: choose the extent, confirm the classes, extract, review. The
 * controller owns everything mutable that is not React (class selection, AOI,
 * the queue store, the one in-flight run, undo history, the accepted overlay and
 * the GeoJSON download). Extraction itself is scene/instance-segment.js and
 * returns flat WGS84 footprints: no heights, no refinement, no 3D geometry.
 *
 * F7 (audit 2026-12-06): the old 751-line `createParseController` closure is now
 * a thin composition of nine responsibility-scoped blocks (runtime, view, state
 * view, selection/AOI, vision model, run, queue, actions, snapshot) sharing one
 * handle `ctl` and one mutable state object `S`; fields, actions and emitted
 * payloads are unchanged.
 */
import { buildGeoJsonExport, suggestedFilename } from '../scene/annotation-export.js'
import { createAnnotationStore } from '../scene/annotation-store.js'
import { downloadText } from '../scene/download.js'
import { createInstancePreview } from '../scene/instance-preview.js'
import { createExtractionFrame, bboxToRing } from '../scene/extraction-frame.js'
import { segmentInstances } from '../scene/instance-segment.js'
import { createSamRefiner } from '../scene/sam-refiner.js'
import { getSelectionTool, peekSelection, subscribeSelection } from '../scene/selection-tools.js'
import { motionDuration } from '../scene/motion.js'
import { bboxFromSelection, isAoiSelectionCapable } from '../scene/aoi.js'
import { DEFAULT_CLASSES, SPORTS_CLASSES, TAXONOMY_LIMITS, buildClassCatalog, sanitizeCustomLabel } from '../../shared/taxonomy.js'
import { isChinese } from '../i18n.js'
import { bindParseSnapshot } from './parse-snapshot.js'

const FILTERS = new Set(['all', 'pending', 'accepted', 'rejected'])
const EXPORT_SCOPES = new Set(['accepted', 'all'])
const DEFAULT_GENERAL_KEYS = new Set(['building', 'vegetation', 'road'])
const PARSE_CONCURRENCY = 4
const LOCATORS = new Set(['onnx', 'fast', 'joint', 'names', 'separate'])
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const round1 = (value) => Math.round(value * 10) / 10

function groundAltitude(viewer, Cesium, lon, lat) {
  const scene = viewer?.scene
  if (!scene) return 0
  const carto = typeof Cesium?.Cartographic?.fromDegrees === 'function'
    ? Cesium.Cartographic.fromDegrees(lon, lat)
    : { longitude: (lon * Math.PI) / 180, latitude: (lat * Math.PI) / 180, height: 0 }
  const readHeight = (fn) => {
    try {
      const value = fn?.(carto)
      return isNumber(value) && value > -500 && value < 9000 ? value : null
    } catch { return null }
  }
  return readHeight((c) => scene.sampleHeight?.(c))
    ?? readHeight((c) => scene.globe?.getHeight?.(c))
    ?? 0
}

function defaultSelectedKeys(profile) {
  if (profile === 'sports') return new Set(SPORTS_CLASSES.map((entry) => entry.key))
  const keys = DEFAULT_CLASSES.filter((entry) => DEFAULT_GENERAL_KEYS.has(entry.key)).map((entry) => entry.key)
  return new Set(keys.length > 0 ? keys : DEFAULT_CLASSES.map((entry) => entry.key))
}

/** Normalise one run report: the UI needs the counters, not the window list. */
function reportOf(report) {
  if (!report || typeof report !== 'object') return null
  return {
    reusedCalls: Number(report.reusedCalls) || 0,
    modelUsed: report.modelUsed ?? null,
    calls: Number(report.calls) || 0,
    usage: report.usage ?? null,
    windows: Number(report.windows) || 0,
    failedWindows: Array.isArray(report.failedWindows) ? report.failedWindows.length : Number(report.failedWindows) || 0,
    complete: report.complete === true,
    instances: Number(report.instances) || 0,
    durationMs: Number(report.durationMs) || 0,
    ...(typeof report.lastDetail === 'string' && report.lastDetail ? { lastDetail: report.lastDetail } : {}),
  }
}

/** Translate a failure code; unknown codes fall back to the model failure copy. */
function failText(t, code) {
  switch (code) {
    case 'restricted_source': return t('selection.restricted')
    case 'unavailable': return t('parse.err.unavailable')
    case 'model_not_visual': return t('parse.err.model_not_visual')
    case 'model_changed': return t('parse.modelChanged')
    case 'model_unknown': return t('parse.err.model_unknown')
    case 'invalid_request': return t('parse.err.invalid_request')
    case 'too_large': return t('parse.err.too_large')
    case 'not_ready': return t('parse.err.not_ready')
    case 'busy': return t('parse.err.busy')
    case 'timeout': return t('parse.err.timeout')
    case 'scene_changed': return t('parse.err.scene_changed')
    default: return t('parse.err.model_failed')
  }
}

/** Ring of a committed selection in degrees, or null when it has no usable area. */
function ringOf(selection, Cesium) {
  if (Array.isArray(selection?.ring) && selection.ring.length >= 3) {
    const ring = selection.ring
      .filter((point) => Array.isArray(point) && isNumber(point[0]) && isNumber(point[1]))
      .map((point) => [point[0], point[1]])
    return ring.length >= 3 ? ring : null
  }
  const positions = Array.isArray(selection?.positions) ? selection.positions : []
  if (positions.length < 3 || typeof Cesium?.Cartographic?.fromCartesian !== 'function') return null
  try {
    const ring = positions.map((position) => {
      const carto = Cesium.Cartographic.fromCartesian(position)
      if (!carto || !isNumber(carto.longitude) || !isNumber(carto.latitude)) throw new Error('no ground point')
      return [Cesium.Math.toDegrees(carto.longitude), Cesium.Math.toDegrees(carto.latitude)]
    })
    return ring.length >= 3 ? ring : null
  } catch {
    return null
  }
}

/** WGS84 bbox of a ring; null for an antimeridian crossing or an empty span. */
function bboxOf(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return null
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const point of ring) {
    const lon = Array.isArray(point) ? point[0] : NaN
    const lat = Array.isArray(point) ? point[1] : NaN
    if (!isNumber(lon) || !isNumber(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) return null
    west = Math.min(west, lon)
    east = Math.max(east, lon)
    south = Math.min(south, lat)
    north = Math.max(north, lat)
  }
  if (!(west < east) || !(south < north) || east - west > 180) return null
  return { west, south, east, north }
}

/** Every mutable field the controller owns, in one place (F7). */
function createParseState(context) {
  return {
    context,
    profile: 'general', selectedKeys: defaultSelectedKeys('general'), phase: 'idle', modelSaving: false,
    reuse: true, locator: 'fast', locatorExplicit: false, locatorWanted: null,
    onnxModel: null, activeModel: '', refinerConfig: { mode: 'off', modelId: 'tinysam-v1', provider: 'auto' },
    runConcurrency: PARSE_CONCURRENCY, samRefiner: null, samRefinerKey: '', probedMetaKey: '',
    multiScale: false, narrowFov: false, panelActive: false, frameInfo: null,
    moveEndOff: null, runStartedAt: 0, busy: false, progress: null,
    report: null, error: null, scope: 'view', filter: 'all',
    selected: [], activeId: null, confirmRerun: false, drawing: null,
    aoi: null, abort: null, disposed: false, unsubscribe: null,
  }
}

/** Handle shared by every block: state, ports and the cross-block registry. */
function createParseRuntime(ctx) {
  const ctl = {
    S: createParseState(ctx),
    store: createAnnotationStore(),
    preview: createInstancePreview(),
    extractionFrame: createExtractionFrame(),
    listeners: new Set(),
    customLabels: [],
    view: null,
    vision: null,
    run: null,
    queue: null,
    stateView: null,
    actions: null,
    snapshots: null,
    selection: null,
  }
  ctl.t = (key, vars) => (typeof ctl.S.context.t === 'function' ? ctl.S.context.t(key, vars) : key)
  ctl.toast = (message) => { try { ctl.S.context.showToast?.(message) } catch { /* toast is best effort */ } }
  ctl.viewerOf = () => ctl.S.context.getViewer?.() ?? null
  ctl.cesiumOf = () => ctl.S.context.getCesium?.() ?? null
  ctl.emit = () => {
    if (ctl.S.disposed) return
    for (const listener of ctl.listeners) { try { listener() } catch { /* isolation */ } }
  }
  ctl.refreshFrame = () => {
    const S = ctl.S
    if (!S.panelActive || S.busy || S.disposed) return
    try {
      S.frameInfo = ctl.extractionFrame.showPreview(ctl.viewerOf(), ctl.cesiumOf(), { scope: S.scope, aoi: S.aoi, narrowFov: S.narrowFov })
    } catch { S.frameInfo = null }
  }
  ctl.changed = () => { ctl.refreshFrame(); ctl.emit() }
  return ctl
}

/** Derived reads and queue/overlay mutations everyone else builds on. */
function createViewBlock(ctl) {
  const { S, store, preview, t, changed } = ctl
  const catalog = () => buildClassCatalog(
    ctl.customLabels,
    S.profile === 'sports' ? SPORTS_CLASSES : DEFAULT_CLASSES,
    isChinese() ? 'zh' : 'en',
  )
  const selectedEntries = () => catalog().filter((entry) => S.selectedKeys.has(entry.key))
  const aoiReady = () => Boolean(S.aoi && S.aoi.bbox)
  const firstId = () => store.getState().candidates[0]?.properties?.id ?? null

  const summaryText = () => {
    const list = catalog()
    const picked = list.filter((entry) => S.selectedKeys.has(entry.key))
    if (picked.length === 0) return t('parse.classesNone')
    if (picked.length === list.length) return t('parse.classesAll', { n: list.length })
    const names = picked.map((entry) => entry.name)
    if (names.length <= 2) return t('parse.classesOnly', { label: names.join(t('parse.listSeparator')) })
    return t('parse.classesCount', { n: names.length })
  }

  const reasonOf = () => {
    if (S.modelSaving) return t('parse.savingModel')
    if (S.busy) return null
    if (!ctl.viewerOf() || !ctl.cesiumOf()) return t('parse.err.not_ready')
    if (selectedEntries().length === 0) return t('parse.needClasses')
    if (S.scope === 'aoi' && !aoiReady()) return t('parse.needAoi')
    return null
  }

  const candidateRows = () => store.getState().candidates.map((feature) => {
    const properties = feature?.properties ?? {}
    return {
      id: properties.id,
      classKey: typeof properties.class_key === 'string' ? properties.class_key : '',
      className: typeof properties.class_name === 'string' ? properties.class_name : '',
      color: typeof properties.color === 'string' ? properties.color : '',
      area_m2: isNumber(properties.area_m2) ? round1(properties.area_m2) : null,
      clippedAtTileEdge: properties.clippedAtTileEdge === true,
      status: properties.status ?? 'pending',
    }
  })

  /** Accepted rows go to the persistent overlay; pending rows render in live preview. */
  const pendingFeatures = () => store.all().filter((feature) => (feature?.properties?.status ?? 'pending') === 'pending')
  const syncOverlay = () => {
    try { preview.showAll(ctl.viewerOf(), ctl.cesiumOf(), pendingFeatures(), S.activeId) } catch { /* preview is best effort */ }
    try {
      S.context.onSyncParse?.({ type: 'FeatureCollection', features: store.accepted() }, t('parse.layerName'))
    } catch { /* overlay sync must never break the queue */ }
  }

  const addCandidates = (features, { replace = true } = {}) => {
    // Replace only after a successful run: a failed/cancelled run keeps the queue.
    if (replace) store.startRun({ mode: 'instances', source: 'ortho', scope: S.scope, classes: selectedEntries().map((entry) => entry.key) })
    if (Array.isArray(features) && features.length > 0) store.addCandidates(features)
    S.selected = []
    S.activeId = firstId()
    syncOverlay()
    changed()
  }

  const stopDrawing = () => {
    if (S.drawing) {
      try { getSelectionTool(ctl.viewerOf(), {})?.cancel?.() } catch { /* best effort */ }
    }
    S.drawing = null
  }

  const adoptSelection = (selection) => {
    const ring = ringOf(selection, ctl.cesiumOf())
    const bbox = ring ? bboxOf(ring) : null
    if (!bbox) return false
    S.aoi = { bbox, ring, area_m2: isNumber(selection?.area_m2) ? round1(selection.area_m2) : null }
    return true
  }

  return { catalog, selectedEntries, aoiReady, firstId, summaryText, reasonOf, candidateRows, pendingFeatures, syncOverlay, addCandidates, stopDrawing, adoptSelection }
}

/** The single render payload the workbench subscribes to. */
function createStateViewBlock(ctl) {
  const { S, store, t } = ctl
  const { catalog, summaryText, reasonOf, aoiReady, candidateRows } = ctl.view

  return {
    getState() {
      const stats = store.stats()
      const counts = { total: stats.total, pending: stats.pending, accepted: stats.accepted, rejected: stats.rejected }
      const reason = reasonOf()
      return {
        phase: S.phase,
        reuse: S.reuse,
        locator: S.locator,
        activeModel: S.activeModel,
        onnxReady: S.onnxModel?.ready === true,
        multiScale: S.multiScale,
        narrowFov: S.narrowFov,
        frameInfo: S.frameInfo,
        visionConfigUrl: S.context.getMeta?.()?.visionConfigUrl,
        visionModelsUrl: S.context.getMeta?.()?.visionModelsUrl,
        sessionId: S.context.getSession?.(),
        busy: S.busy,
        startedAt: S.busy ? S.runStartedAt : 0,
        progress: S.progress,
        classes: {
          profile: S.profile,
          catalog: catalog().map((entry) => ({
            id: entry.id,
            key: entry.key,
            name: entry.name,
            color: entry.color,
            definition: entry.definition,
            custom: entry.custom === true,
            on: S.selectedKeys.has(entry.key),
          })),
          custom: ctl.customLabels.slice(),
          summary: summaryText(),
        },
        scope: S.scope,
        aoi: {
          ready: aoiReady(),
          area_m2: isNumber(S.aoi?.area_m2) ? round1(S.aoi.area_m2) : null,
          drawing: Boolean(S.drawing),
        },
        candidates: candidateRows(),
        counts,
        filter: S.filter,
        selected: S.selected.slice(),
        activeId: S.activeId,
        report: S.report,
        error: S.error,
        canRun: !S.busy && reason === null,
        reason,
        confirmRerun: S.confirmRerun,
        rerun: S.confirmRerun ? { total: counts.total, accepted: counts.accepted } : null,
        primaryLabel: S.busy ? t('parse.stop') : (counts.total > 0 ? t('parse.rerun') : t('parse.start')),
      }
    },
  }
}

/** Selection tool + camera hooks: AOI commits and live frame refresh. */
function createSelectionBlock(ctl) {
  const { S, t, toast, changed, refreshFrame, emit, view } = ctl
  const { adoptSelection } = view

  const onSelection = (event) => {
    if (S.disposed) return
    const type = event?.type
    if (type === 'commit') {
      // A selection committed outside the workbench is never hijacked as an AOI.
      if (!S.drawing && S.scope !== 'aoi') return
      S.drawing = null
      if (!adoptSelection(event?.selection)) {
        S.aoi = null
        toast(t('parse.err.antimeridian'))
        changed()
        return
      }
      S.scope = 'aoi'
      S.confirmRerun = false
      changed()
      return
    }
    if (type === 'cancel') {
      if (!S.drawing) return
      S.drawing = null
      changed()
      return
    }
    if (type === 'clear') {
      S.drawing = null
      S.aoi = null
      changed()
    }
  }

  const bindMoveEnd = () => {
    try { S.moveEndOff?.() } catch { /* ignore */ }
    S.moveEndOff = null
    const moveEnd = ctl.viewerOf()?.camera?.moveEnd
    if (typeof moveEnd?.addEventListener === 'function') {
      const onEnd = () => { if (S.panelActive && !S.busy && !S.disposed) { refreshFrame(); emit() } }
      moveEnd.addEventListener(onEnd)
      S.moveEndOff = () => { try { moveEnd.removeEventListener?.(onEnd) } catch { /* ignore */ } }
    }
  }

  const attach = () => {
    ctl.vision.probeMetaCapabilities()
    if (S.panelActive) bindMoveEnd()
    try {
      S.unsubscribe?.()
      S.unsubscribe = subscribeSelection(ctl.viewerOf(), onSelection)
    } catch {
      S.unsubscribe = null
    }
  }

  return { onSelection, bindMoveEnd, attach }
}

/** Vision backend discovery: config probe, active model name, ONNX refiner. */
function createVisionBlock(ctl) {
  const { S, t, emit } = ctl

  const syncVisionState = ({ config, probe, model } = {}) => {
    const wasReady = S.onnxModel?.ready === true && S.refinerConfig.mode === 'onnx-sam'
    if (model !== undefined) S.onnxModel = model
    if (config && typeof config === 'object') {
      if (config.refiner && typeof config.refiner === 'object') {
        S.refinerConfig = { ...S.refinerConfig, ...config.refiner }
      }
      if (config.mode === 'openai-compat' && Number.isFinite(Number(config.openaiCompat?.concurrency))) {
        S.runConcurrency = Math.max(1, Math.min(6, Math.round(Number(config.openaiCompat.concurrency))))
      } else {
        S.runConcurrency = PARSE_CONCURRENCY
      }
      S.activeModel = probe?.model
        || (config.mode === 'openai-compat' ? config.openaiCompat?.model : config.dshModel?.model)
        || (config.mode === 'dsh-default' ? t('parse.mode.dsh-default') : '')
    } else if (probe?.model) {
      S.activeModel = probe.model
    }
    const ready = S.onnxModel?.ready === true && S.refinerConfig.mode === 'onnx-sam'
    if (ready && (!S.locatorExplicit || S.locatorWanted === 'onnx' || !wasReady)) S.locator = 'onnx'
    else if (!ready && S.locator === 'onnx') S.locator = 'fast'
    emit()
  }

  const probeMetaCapabilities = () => {
    const meta = S.context.getMeta?.()
    const cfgUrl = meta?.visionConfigUrl
    const modelsUrl = meta?.visionModelsUrl
    if (typeof fetch !== 'function' || (!cfgUrl && !modelsUrl)) return
    const key = `${cfgUrl || ''}|${modelsUrl || ''}`
    if (key === S.probedMetaKey) return
    S.probedMetaKey = key
    const sess = S.context.getSession?.()
    const pCfg = cfgUrl
      ? fetch(cfgUrl, { credentials: 'same-origin', headers: { 'x-dsh-panel': 'vision-config', ...(sess ? { 'x-dsh-session': sess } : {}) } })
          .then(r => (r.ok ? r.json() : null)).catch(() => null)
      : Promise.resolve(null)
    const pMod = modelsUrl
      ? fetch(modelsUrl, { credentials: 'same-origin', headers: { 'x-dsh-panel': 'vision-config' } })
          .then(r => (r.ok ? r.json() : null)).catch(() => null)
      : Promise.resolve(null)
    void Promise.all([pCfg, pMod]).then(([cfgRes, modRes]) => {
      if (S.disposed) return
      if (cfgRes?.config || modRes?.model) syncVisionState({ config: cfgRes?.config, probe: cfgRes?.probe, model: modRes?.model })
    })
  }

  const ensureRefiner = () => {
    if (S.locator !== 'onnx' || S.onnxModel?.ready !== true || !S.onnxModel?.baseUrl) return null
    const nextKey = `${S.onnxModel.baseUrl}|${S.refinerConfig.provider}`
    if (S.samRefiner && S.samRefinerKey === nextKey) return S.samRefiner
    void S.samRefiner?.dispose?.()
    S.samRefiner = createSamRefiner({
      baseUrl: S.onnxModel.baseUrl,
      runtimeEntry: S.onnxModel.runtimeEntry,
      encoderFile: S.onnxModel.encoderFile,
      decoderFile: S.onnxModel.decoderFile,
      provider: S.refinerConfig.provider,
    })
    S.samRefinerKey = nextKey
    return S.samRefiner
  }

  return { syncVisionState, probeMetaCapabilities, ensureRefiner }
}

/** One extraction run: guards, segmentInstances wiring, result folding. */
function createRunBlock(ctl) {
  const { S, t, toast, store, preview, extractionFrame, view, refreshFrame, emit } = ctl
  const { addCandidates } = view

  const executeRun = async () => {
    if (S.busy || S.modelSaving) return
    const viewer = ctl.viewerOf()
    const Cesium = ctl.cesiumOf()
    if (!viewer || !Cesium) { S.error = { code: 'not_ready', message: failText(t, 'not_ready') }; S.phase = 'error'; emit(); return }
    const entries = view.selectedEntries()
    if (entries.length === 0) { toast(t('parse.needClasses')); return }
    if (S.scope === 'aoi' && !view.aoiReady()) { toast(t('parse.needAoi')); return }
    const meta = S.context.getMeta?.() ?? {}
    if (typeof meta?.visionInstancesUrl !== 'string' || meta.visionInstancesUrl.trim() === '') {
      S.error = { code: 'unavailable', message: failText(t, 'unavailable') }
      S.phase = 'error'
      emit()
      return
    }
    preview.clear()
    extractionFrame.clear()
    S.runStartedAt = Date.now()
    S.busy = true
    S.phase = 'capturing'
    S.progress = null
    S.report = null
    S.error = null
    S.confirmRerun = false
    emit()
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    S.abort = controller
    let activeCaptureRing = null
    let subdivided = 0
    let liveStage = null
    try {
      const activeRefiner = ctl.vision.ensureRefiner()
      const useOnnx = S.locator === 'onnx' && Boolean(activeRefiner)
      if (useOnnx) void activeRefiner?.warmup?.()
      const result = await segmentInstances({
        viewer,
        Cesium,
        meta,
        sessionId: S.context.getSession?.(),
        multiScale: S.multiScale,
        grounded: S.locator === 'fast' ? false : (useOnnx ? true : undefined),
        namedLabels: S.locator === 'names',
        separateClasses: S.locator === 'separate',
        reuse: S.reuse,
        concurrency: S.runConcurrency,
        resolutionScale: 1,
        tileSize: useOnnx ? 1024 : 768,
        halo: useOnnx ? 48 : 80,
        batchTrace: false,
        narrowFov: S.narrowFov,
        refiner: activeRefiner,
        bbox: S.scope === 'aoi' ? S.aoi?.bbox ?? null : null,
        classes: entries.map((entry) => ({
          id: entry.id, name: entry.name, definition: entry.definition, key: entry.key, color: entry.color,
        })),
        signal: controller?.signal ?? null,
        onCaptured: (event) => {
          if (S.disposed) return
          S.phase = 'segmenting'
          activeCaptureRing = (S.scope === 'aoi' ? S.aoi?.ring : null) || event?.ring || bboxToRing(event?.bbox)
          if (activeCaptureRing) extractionFrame.showActive(viewer, Cesium, activeCaptureRing, null)
          const total = Number(event?.total) || 0
          S.progress = { done: 0, total, subdivided: 0 }
          S.report = { calls: 0, windows: total, failedWindows: 0, complete: false, instances: 0, durationMs: 0 }
          emit()
        },
        onProgress: (event) => {
          if (S.disposed) return
          S.phase = 'segmenting'
          liveStage = null
          const done = Number(event?.done) || 0
          S.progress = { done, total: Number(event?.total) || 0, subdivided, stage: null }
          S.report = { calls: done, windows: Number(event?.total) || 0, failedWindows: 0, complete: false, instances: Number(event?.found) || 0, durationMs: 0 }
          emit()
        },
        onScanTile: (tileRing, liveFeatures, retrying, stage) => {
          if (retrying) subdivided += 1
          if (S.disposed) return
          if (stage) { liveStage = stage; S.progress = { ...(S.progress || { done: 0, total: 1 }), subdivided, stage: liveStage }; emit() }
          if (activeCaptureRing) extractionFrame.showActive(viewer, Cesium, activeCaptureRing, tileRing, liveFeatures)
        },
      })
      if (S.disposed) return
      S.report = reportOf(result?.report)
      const features = Array.isArray(result?.collection?.features) ? result.collection.features : []
      const prepared = features.map((feature, index) => {
        const props = feature?.properties ?? {}
        const className = typeof props.class_name === 'string' && props.class_name !== '' ? props.class_name : (props.class_key ?? '')
        return {
          ...feature,
          properties: {
            ...props,
            class: className,
            class_key: typeof props.class_key === 'string' ? props.class_key : className,
            class_name: className,
            color: typeof props.color === 'string' ? props.color : '',
            name: typeof props.name === 'string' && props.name !== '' ? props.name : `${className} ${index + 1}`,
            source: 'ortho',
            source_kind: 'ortho',
          },
        }
      })
      if (result?.cancelled === true) {
        if (prepared.length > 0) addCandidates(prepared, { replace: false })
        else S.report = null
        S.error = null
        S.phase = store.getState().candidates.length > 0 ? 'review' : 'idle'
        S.progress = null
        toast(t('parse.cancelledPartial', { n: prepared.length }))
        return
      }
      if (prepared.length === 0 && S.report?.complete === false) {
        const base = t('parse.partialFailed')
        S.error = { code: 'partial_failed', message: S.report?.lastDetail ? `${base} (${S.report.lastDetail})` : base }
        S.phase = 'error'
        S.progress = null
        return
      }
      addCandidates(prepared, { replace: true })
      S.error = null
      S.phase = 'review'
      S.progress = null
      const failed = S.report?.failedWindows ?? 0
      if (features.length > 0 && failed > 0) toast(t('parse.candidatesPartial', { n: features.length, failed }))
      else if (features.length > 0) toast(t('parse.candidates', { n: features.length }))
      else toast(t('parse.noInstances'))
    } catch (failure) {
      if (S.disposed) return
      const aborted = controller?.signal?.aborted === true || failure?.name === 'AbortError'
      if (aborted) {
        S.error = null
        S.phase = store.getState().candidates.length > 0 ? 'review' : 'idle'
        S.progress = null
        toast(t('parse.cancelled'))
      } else {
        const code = typeof failure?.code === 'string' && failure.code !== '' ? failure.code : 'model_failed'
        const base = failText(t, code)
        const detail = typeof failure?.detail === 'string' ? failure.detail.trim() : ''
        S.error = { code, message: detail && detail !== code ? `${base} (${detail})` : base }
        S.phase = 'error'
        S.progress = null
      }
    } finally {
      if (S.abort === controller) S.abort = null
      if (!S.disposed) {
        S.busy = false
        if (S.error === null && (S.phase !== 'review')) S.phase = store.getState().candidates.length > 0 ? 'review' : 'idle'
        if (S.panelActive) refreshFrame()
        else extractionFrame.clear()
        emit()
      }
    }
  }

  /** One run at a time; a reviewed queue asks for an inline confirmation first. */
  const startRun = () => {
    if (S.busy) return
    if (store.getState().candidates.length > 0) { S.confirmRerun = true; emit(); return }
    void executeRun()
  }

  const runExport = (nextScope) => {
    const target = EXPORT_SCOPES.has(nextScope) ? nextScope : 'accepted'
    const features = target === 'all' ? store.all() : store.accepted()
    const { collection, count } = buildGeoJsonExport(features)
    if (count === 0) { toast(t('parse.exportEmpty')); return false }
    const written = downloadText(suggestedFilename(), JSON.stringify(collection, null, 2), 'application/geo+json')
    if (!written) { toast(t('parse.exportEmpty')); return false }
    toast(t('parse.exported', { n: count }))
    return true
  }

  return { executeRun, startRun, runExport }
}

/** Queue mutations shared by the row actions and the undo/redo pair. */
function createQueueBlock(ctl) {
  const { S, t, toast, store, changed, view } = ctl

  const setStatus = (ids, status, toastKey) => {
    const list = normalizeIds(ids)
    if (list.length === 0) return
    store.setStatus(list, status)
    const reviewed = new Set(list)
    S.selected = S.selected.filter(id => !reviewed.has(id))
    view.syncOverlay()
    if (toastKey) toast(t(toastKey, { n: list.length }))
    changed()
  }

  const afterHistory = (step) => {
    if (S.busy || !step().ok) return
    const live = new Set(store.getState().candidates.map((feature) => feature.properties.id))
    S.selected = S.selected.filter((id) => live.has(id))
    if (!live.has(S.activeId)) S.activeId = view.firstId()
    view.syncOverlay()
    changed()
  }

  return { setStatus, afterHistory }
}

/** The `actions` surface consumed by the workbench UI. */
function createActionsBlock(ctl) {
  const { S, t, toast, store, preview, extractionFrame, view, run, queue, emit, changed } = ctl
  const { catalog, adoptSelection, stopDrawing, syncOverlay, pendingFeatures, firstId } = view
  const { executeRun, startRun, runExport } = run
  const { setStatus, afterHistory } = queue

  const actions = {
    setModelSaving(on) { S.modelSaving = on === true; emit() },
    onVisionConfigSync(payload) { ctl.vision.syncVisionState(payload) },
    setReuse(on) { if (!S.busy) { S.reuse = on === true; emit() } },
    setLocator(mode) {
      if (S.busy || !LOCATORS.has(mode)) return
      if (mode === 'onnx' && S.onnxModel?.ready !== true) return
      S.locator = mode
      S.locatorExplicit = true
      emit()
    },
    setMultiScale(on) { if (!S.busy) { S.multiScale = on === true; emit() } },
    setNarrowFov(on) { if (!S.busy) { S.narrowFov = on === true; changed() } },
    setScope(next) {
      if (S.busy) return
      S.confirmRerun = false
      S.scope = next === 'aoi' ? 'aoi' : 'view'
      if (S.scope === 'aoi' && !S.aoi) {
        const live = peekSelection(ctl.viewerOf())
        if (isAoiSelectionCapable(live)) adoptSelection(live)
      }
      changed()
    },
    startDrawAoi(kind = 'rect') {
      if (S.busy) return
      const viewer = ctl.viewerOf()
      if (!viewer) { toast(t('parse.err.not_ready')); return }
      let tool = null
      try {
        tool = getSelectionTool(viewer, {
          getCesium: S.context.getCesium,
          t,
          showToast: S.context.showToast,
          onActivate: S.context.onActivateSelection,
        })
      } catch {
        tool = null
      }
      if (!tool) { toast(t('parse.err.not_ready')); return }
      const mode = kind === 'polygon' ? 'polygon' : 'rect'
      let started = false
      try { started = tool.start(mode) !== false } catch { started = false }
      S.scope = 'aoi'
      S.drawing = started ? { kind: mode } : null
      S.confirmRerun = false
      changed()
    },
    clearAoi() {
      if (S.busy) return
      stopDrawing()
      S.aoi = null
      S.confirmRerun = false
      try { getSelectionTool(ctl.viewerOf(), {})?.clear?.() } catch { /* best effort */ }
      changed()
    },
    setClassProfile(next) {
      if (S.busy || !['general', 'sports'].includes(next) || next === S.profile) return
      S.profile = next
      S.selectedKeys = defaultSelectedKeys(S.profile)
      S.confirmRerun = false
      changed()
    },
    toggleClass(key) {
      if (S.busy || typeof key !== 'string' || !catalog().some((entry) => entry.key === key)) return
      if (S.selectedKeys.has(key)) S.selectedKeys.delete(key)
      else S.selectedKeys.add(key)
      S.confirmRerun = false
      changed()
    },
    addCustomClass(label) {
      if (S.busy) return
      const clean = sanitizeCustomLabel(label)
      if (clean === '') { toast(t('parse.customInvalid')); return }
      const existing = catalog().find((entry) => entry.name === clean || entry.key === clean)
      if (existing) { S.selectedKeys.add(existing.key); changed(); return }
      if (catalog().length >= TAXONOMY_LIMITS.maxClasses) { toast(t('parse.classLimit')); return }
      ctl.customLabels.push(clean)
      S.selectedKeys.add(`custom:${clean}`)
      S.confirmRerun = false
      changed()
    },
    resetClasses() {
      if (S.busy) return
      ctl.customLabels.length = 0
      S.selectedKeys = defaultSelectedKeys(S.profile)
      S.confirmRerun = false
      changed()
    },
    run() { startRun() },
    confirmRun() {
      if (S.busy) return
      S.confirmRerun = false
      void executeRun()
    },
    cancelRerun() { S.confirmRerun = false; changed() },
    stop() {
      if (!S.busy) return
      try { S.abort?.abort?.() } catch { /* best effort */ }
      stopDrawing()
      emit()
    },
    setFilter(next) {
      if (!FILTERS.has(next)) return
      S.filter = next
      S.selected = []
      const rows = store.getState().candidates
      const visible = (S.filter === 'all' ? rows : rows.filter((feature) => (feature?.properties?.status ?? 'pending') === S.filter))
        .map((feature) => feature.properties.id)
      S.activeId = visible.includes(S.activeId) ? S.activeId : (visible[0] ?? null)
      changed()
    },
    select(ids) {
      const wanted = new Set(Array.isArray(ids) ? ids : [])
      S.selected = store.getState().candidates.map((feature) => feature.properties.id).filter((id) => wanted.has(id))
      emit()
    },
    activate(id) {
      if (S.busy) return
      S.activeId = typeof id === 'string' ? id : null
      preview.showAll(ctl.viewerOf(), ctl.cesiumOf(), pendingFeatures(), S.activeId)
      emit()
    },
    deactivate() { S.panelActive = false; S.moveEndOff?.(); S.moveEndOff = null; stopDrawing(); preview.clear(); extractionFrame.clear() },
    adopt(ids) { setStatus(ids, 'accepted', 'parse.adopted') },
    reject(ids) { setStatus(ids, 'rejected') },
    restore(ids) { setStatus(ids, 'pending') },
    remove(ids) {
      const list = normalizeIds(ids)
      if (list.length === 0) return
      store.remove(list)
      const live = new Set(store.getState().candidates.map((feature) => feature.properties.id))
      S.selected = S.selected.filter((id) => live.has(id))
      if (!live.has(S.activeId)) S.activeId = firstId()
      syncOverlay()
      changed()
    },
    undo() { afterHistory(() => store.undo()) },
    redo() { afterHistory(() => store.redo()) },
    flyTo(id) {
      const viewer = ctl.viewerOf()
      const Cesium = ctl.cesiumOf()
      if (!viewer || !Cesium) return
      const ring = store.getState().candidates.find((item) => item.properties?.id === id)?.geometry?.coordinates?.[0]
      const lons = Array.isArray(ring) ? ring.map((point) => point?.[0]).filter(isNumber) : []
      const lats = Array.isArray(ring) ? ring.map((point) => point?.[1]).filter(isNumber) : []
      if (lons.length < 2 || lats.length < 2) return
      const [minLon, maxLon] = [Math.min(...lons), Math.max(...lons)]
      const [minLat, maxLat] = [Math.min(...lats), Math.max(...lats)]
      if (!(maxLon > minLon) || !(maxLat > minLat)) return
      const centerLon = (minLon + maxLon) / 2
      const centerLat = (minLat + maxLat) / 2
      const aglAltitude = Math.max(180, Math.min(6000, ((maxLon - minLon) + (maxLat - minLat)) * 111320 * 2.5))
      const altitude = groundAltitude(viewer, Cesium, centerLon, centerLat) + aglAltitude
      actions.activate(id)
      try {
        viewer.camera?.flyTo?.({
          destination: Cesium.Cartesian3.fromDegrees(centerLon, centerLat, altitude),
          orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
          // C1: reduced motion jumps straight to the candidate.
          duration: motionDuration(0.9),
        })
      } catch { /* the camera may already be flying */ }
      emit()
    },
    exportGeoJson(nextScope) { return runExport(nextScope) },
    clearAll() {
      const ids = store.getState().candidates.map((feature) => feature.properties.id)
      if (ids.length > 0) store.remove(ids)
      S.selected = []
      S.activeId = null
      S.confirmRerun = false
      S.error = null
      S.report = null
      S.phase = 'idle'
      S.progress = null
      syncOverlay()
      changed()
    },
  }

  return { actions }
}

/** Session snapshot: restored class selection, scope and queue. */
function createSnapshotBlock(ctl) {
  const { S, store, changed, view } = ctl
  const snapshotBridge = bindParseSnapshot({
    store,
    getCounts: () => {
      const stats = store.stats()
      return { total: stats.total, pending: stats.pending, accepted: stats.accepted, rejected: stats.rejected }
    },
    onRestored: (firstId) => {
      S.activeId = firstId
      S.selected = []
      S.error = null
      S.phase = store.getState().candidates.length > 0 ? 'review' : 'idle'
      view.syncOverlay()
      changed()
    },
  })

  const snapshotPayload = () => {
    const base = snapshotBridge.snapshotPayload()
    return base
      ? { ...base, customClasses: ctl.customLabels.slice(), scope: S.scope, multiScale: S.multiScale, locator: S.locator, reuse: S.reuse, profile: S.profile, selectedKeys: [...S.selectedKeys] }
      : null
  }

  const restoreSnapshot = (payload) => {
    if (!payload || typeof payload !== 'object') return false
    S.profile = payload?.profile === 'sports' ? 'sports' : 'general'
    S.selectedKeys = defaultSelectedKeys(S.profile)
    const labels = Array.isArray(payload?.customClasses)
      ? payload.customClasses.map((label) => sanitizeCustomLabel(label)).filter((label) => label !== '')
      : []
    ctl.customLabels.length = 0
    ctl.customLabels.push(...labels.slice(0, TAXONOMY_LIMITS.maxClasses))
    for (const label of ctl.customLabels) S.selectedKeys.add(`custom:${label}`)
    if (Array.isArray(payload?.selectedKeys)) {
      const known = new Set(view.catalog().map(entry => entry.key))
      S.selectedKeys = new Set(payload.selectedKeys.filter(key => known.has(key)))
    }
    S.reuse = payload?.reuse !== false
    if (LOCATORS.has(payload?.locator)) {
      S.locatorWanted = payload.locator
      S.locator = payload.locator === 'onnx' && S.onnxModel?.ready !== true ? 'fast' : payload.locator
    } else {
      S.locator = S.onnxModel?.ready === true && S.refinerConfig.mode === 'onnx-sam' ? 'onnx' : 'fast'
    }
    S.multiScale = payload?.multiScale === true
    const restored = snapshotBridge.restoreSnapshot(payload)
    if (payload?.scope === 'aoi' || payload?.scope === 'view') S.scope = payload.scope
    if (!restored && labels.length === 0 && !Array.isArray(payload.selectedKeys)) return false
    if (!restored) S.phase = 'idle'
    // The bridge emits when it hydrated a queue; emit again for the restored scope.
    changed()
    return true
  }

  return { snapshotBridge, snapshotPayload, restoreSnapshot }
}

export function createParseController(ctx) {
  const ctl = createParseRuntime(ctx)
  ctl.view = createViewBlock(ctl)
  ctl.vision = createVisionBlock(ctl)
  ctl.run = createRunBlock(ctl)
  ctl.queue = createQueueBlock(ctl)
  ctl.stateView = createStateViewBlock(ctl)
  ctl.actions = createActionsBlock(ctl)
  ctl.snapshots = createSnapshotBlock(ctl)
  ctl.selection = createSelectionBlock(ctl)
  ctl.selection.attach()

  const { actions } = ctl.actions
  const { snapshotPayload, restoreSnapshot } = ctl.snapshots

  return {
    getState: ctl.stateView.getState,
    updateContext(next) { if (next && typeof next === 'object') ctl.S.context = next },
    subscribe(listener) {
      ctl.listeners.add(listener)
      return () => ctl.listeners.delete(listener)
    },
    actions,
    refresh() { ctl.S.panelActive = true; ctl.selection.attach(); ctl.changed() },
    dispose() {
      const S = ctl.S
      S.disposed = true
      S.panelActive = false
      S.moveEndOff?.(); S.moveEndOff = null
      ctl.preview.clear()
      ctl.extractionFrame.clear()
      void S.samRefiner?.dispose?.()
      S.samRefiner = null
      try { S.abort?.abort?.() } catch { /* best effort */ }
      ctl.view.stopDrawing()
      try { S.unsubscribe?.() } catch { /* best effort */ }
      S.unsubscribe = null
      ctl.listeners.clear()
    },
    snapshotPayload,
    restoreSnapshot,
    notify(message) { ctl.toast(message) },
    // Exposed for tests: the queue and the selection event entry point.
    store: ctl.store,
    _onSelection: ctl.selection.onSelection,
  }
}

/** Accept a single id or a list and drop everything that is not a store id. */
function normalizeIds(ids) {
  if (typeof ids === 'string') return ids === '' ? [] : [ids]
  if (!Array.isArray(ids)) return []
  return ids.filter((id) => typeof id === 'string' && id !== '')
}
