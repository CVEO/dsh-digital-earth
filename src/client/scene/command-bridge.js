/**
 * scene/command-bridge.js — the panel command dispatcher.
 *
 * Extracted from ViewerSurface in v1.6 Phase 2: every earth_scene action plus the
 * internal authorize/capture/analyze/shader/report commands, each returning a
 * model-readable value or throwing an actionable error. Handlers and refs are
 * injected so the module holds no React state and cannot pin a stale viewer.
 */
import { clearExtractionOverlay, runAgentExtraction } from './agent-extract.js'
import { pickFromCaptureView } from './capture-view.js'
import { canvasCssSize } from './screen-coords.js'
import { motionDuration } from './motion.js'
import { pickViewportPoints } from './screen-pick.js'
import { selectSceneLayer } from './select-layer.js'
import { mountTaskProgress, progressPatch } from '../ui/task-progress.js'

export function createCommandBridge(deps) {
  const cesiumRef = { get current() { return deps.getCesium() } }
  const viewerRef = { get current() { return deps.getViewer() } }
  const sourcesRef = { get current() { return deps.getSources() } }
  const layersRef = { get current() { return deps.getLayers() } }
  const metaRef = { get current() { return deps.getMeta() } }
  const agentOverlayRef = { get current() { return deps.getAgentOverlays() } }
  const t = deps.t
  const findLayer = deps.findLayer
  const normalizeAccessRequest = deps.normalizeAccessRequest
  const askPathAccess = deps.askPathAccess
  const collectSceneStatus = deps.collectSceneStatus
  const captureScene = deps.captureScene
  const redactUrl = deps.redactUrl
  const analyzeCommand = deps.analyzeCommand
  const shaderCommand = deps.shaderCommand
  const message = deps.message
  const sourceOfLayer = deps.sourceOfLayer
  const layerRuntime = deps.layerRuntime
  const localPathToUrl = deps.localPathToUrl
  const loadTileset = deps.loadTileset
  const removeLayer = deps.removeLayer
  const setLayerVisible = deps.setLayerVisible
  const applyImagery = deps.applyImagery
  const updateSettings = deps.updateSettings
  const applyTerrain = deps.applyTerrain
  const clampNumber = deps.clampNumber
  const delay = deps.delay
  const resetView = deps.resetView
  const pickResult = deps.pickResult
  const clearAgentOverlays = deps.clearAgentOverlays
  const drawAgentOverlay = deps.drawAgentOverlay
  const measureAgentOverlay = deps.measureAgentOverlay
  const buildSceneReport = deps.buildSceneReport
  const getSelection = deps.getSelection
  const setRasterFrame = deps.setRasterFrame
  // One Agent extraction per panel: a second concurrent run would fight over the
  // same overlay and the same viewport capture.
  let agentExtractActive = false

      async function runCommand(action, args = {}, session = null) {
        const Cesium = cesiumRef.current
        const viewer = viewerRef.current
        const config = sourcesRef.current ?? { imagery: [], terrain: [], settings: {} }
        const layerList = () => layersRef.current.map((layer) => layer.name).join(', ') || '—'
        const requireLayer = () => {
          const token = typeof args.layer === 'string' ? args.layer.trim() : ''
          if (!token) throw new Error(t('agent.missingLayer'))
          const layer = findLayer(token)
          if (!layer) throw new Error(t('agent.unknownLayer', { name: token, list: layerList() }))
          return layer
        }

        // Internal bridge action (not part of the earth_scene tool schema): the Host
        // resolved a local path but the whitelist rejected it, so ask the user in
        // the panel. Allow only after /scan registered the folder; the Host then
        // re-validates and sends the real `load` with the resolved target path.
        if (action === 'authorize') {
          const request = normalizeAccessRequest(args)
          if (!request.directory) throw new Error(`access_denied: ${t('access.badPath')}`)
          const decision = await askPathAccess(request)
          if (!decision.allowed) throw new Error(`access_denied: ${decision.message || t('access.denied')}`)
          return { authorized: true, directory: decision.directory }
        }
        if (action === 'status') return collectSceneStatus()
        if (action === 'capture') {
          const saved = await captureScene(
            {
              width: args.width,
              format: args.format,
              include_hud: args.include_hud,
              label: args.label,
            },
            session,
          )
          const status = await collectSceneStatus()
          // P0 4.1: capture provenance is additive — the panel computed it at
          // capture time and the Host validated/stored it beside the image. `view`
          // stays for older readers, and every value is null when unknown.
          const metadata = saved.metadata !== null && typeof saved.metadata === 'object' && !Array.isArray(saved.metadata) ? saved.metadata : null
          const metadataCamera = metadata?.camera !== null && typeof metadata?.camera === 'object' && !Array.isArray(metadata.camera) ? metadata.camera : null
          const metadataCenter = metadata?.center !== null && typeof metadata?.center === 'object' && !Array.isArray(metadata.center) ? metadata.center : null
          const metadataCorners = metadata?.corners_wgs84 !== null && typeof metadata?.corners_wgs84 === 'object' && !Array.isArray(metadata.corners_wgs84) ? metadata.corners_wgs84 : null
          const metadataRect = metadata?.view_rectangle !== null && typeof metadata?.view_rectangle === 'object' && !Array.isArray(metadata.view_rectangle) ? metadata.view_rectangle : null
          return {
            path: saved.path,
            url: redactUrl(saved.url),
            width: saved.width,
            height: saved.height,
            bytes: saved.bytes,
            hud_hidden: saved.hud !== true,
            layers_visible: layersRef.current.filter((layer) => layer.visible).length,
            view: status.view,
            ...(typeof metadata?.capture_id === 'string' ? { capture_id: metadata.capture_id } : {}),
            captured_at: typeof metadata?.captured_at === 'string' ? metadata.captured_at : null,
            camera: metadataCamera ?? status.view,
            center: metadataCenter,
            corners_wgs84: metadataCorners,
            view_rectangle: metadataRect,
            ground_resolution_m_per_px: typeof metadata?.ground_resolution_m_per_px === 'number' && Number.isFinite(metadata.ground_resolution_m_per_px)
              ? metadata.ground_resolution_m_per_px
              : null,
            height_reference: typeof metadata?.height_reference === 'string' ? metadata.height_reference : 'ellipsoid',
            layers: Array.isArray(metadata?.layers) ? metadata.layers : [],
            metadata_path: typeof saved.metadata_path === 'string' ? saved.metadata_path : null,
          }
        }
        // B2 analysis bridge: profile / flood / sunlight / clear (Host tool
        // `earth_analyze`); the Host validates the operation before sending it.
        // Checked before the generic readiness guard so every analysis failure
        // (including a cold viewer) carries an actionable "next:" step.
        if (action === 'analyze') {
          try {
            return await analyzeCommand(args)
          } catch (error) {
            const text = message(error)
            // Every analysis failure must end in an actionable next step.
            if (text.includes('next:')) throw error
            throw new Error(`${text} next: 用 earth_scene 检查面板与数据状态后重试，或先执行 analyze clear。`)
          }
        }
        // B3 shader bridge: apply / reset / list (Host tool `earth_shader`). Like
        // analysis, it is checked before the generic readiness guard so a cold
        // viewer still produces a model-facing "next:" instead of a dead end.
        if (action === 'shader') {
          try {
            return await shaderCommand(args)
          } catch (error) {
            const text = message(error)
            if (text.includes('next:')) throw error
            throw new Error(`${text} next: 用 earth_scene 的 list 动作确认图层后，先 shader reset 再重试。`)
          }
        }
        if (!Cesium || !viewer) throw new Error(t('agent.notReady'))

        if (action === 'inspect') {
          const layer = requireLayer()
          const source = sourceOfLayer(layer)
          if (!source) throw new Error(t('agent.unknownSource', { name: layer.name }))
          // The Host analyses the tileset itself; the panel only resolves the
          // layer to its original source and adds live runtime counters.
          return { layer: layer.name, source, runtime: layerRuntime(layer) }
        }
        if (action === 'list') {
          const status = await collectSceneStatus()
          return {
            layers: status.layers,
            sources: status.sources,
            imagery: status.imagery,
            terrain: status.terrain,
            ...(Array.isArray(status.raster_overlays) && status.raster_overlays.length > 0
              ? { raster_overlays: status.raster_overlays }
              : {}),
          }
        }
        if (action === 'frame') {
          if (typeof setRasterFrame !== 'function') throw new Error(t('agent.notReady'))
          return await setRasterFrame({
            layer: typeof args.layer === 'string' ? args.layer.trim() : '',
            frame: args.frame,
            time: typeof args.time === 'string' ? args.time.trim() : '',
          })
        }
        if (action === 'add_asset') {
          const layer = await deps.openIon(args)
          return { loaded: true, layer: { id: layer.id, name: layer.name, visible: layer.visible } }
        }
        if (action === 'load') {
          const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
          let url = typeof args.url === 'string' ? args.url.trim() : ''
          if (!url && rawPath) {
            try {
              url = /^https?:/i.test(rawPath) ? rawPath : await localPathToUrl(rawPath)
            } catch (error) {
              throw new Error(t('agent.dirDenied', { message: message(error) }))
            }
          }
          // Local tiles are served through the Host's own token route, which is a
          // same-origin path (`/api/3dviewer/tiles/...`) rather than an absolute
          // http(s) URL. Accepting only http(s) here made every `path` load fail
          // with "agent.missingUrl" even after the folder was authorised.
          const localTilesBase = typeof metaRef.current?.tilesBase === 'string' ? metaRef.current.tilesBase : ''
          const isHostTilesUrl = localTilesBase !== '' && url.startsWith(localTilesBase)
          if (!/^https?:\/\//i.test(url) && !isHostTilesUrl) throw new Error(t('agent.missingUrl'))
          // `name` is display-only: the extension service passes it through
          // (`runCommand(sessionId, 'load', { path, name })`) so a sibling plugin
          // can label the layer it pushed. It never influences `url`/`path`
          // resolution, the Host allowlist, the authorize prompt or error codes;
          // without it the label stays the path's last two segments, and a
          // URL-only load keeps `undefined` so `loadTileset` derives its own.
          const requestedName = typeof args.name === 'string' ? args.name.trim() : ''
          const label = requestedName !== ''
            ? requestedName
            : rawPath
              ? rawPath.replace(/\\/g, '/').split('/').filter(Boolean).slice(-2).join('/')
              : undefined
          const source = rawPath && !/^https?:\/\//i.test(rawPath)
            ? { kind: 'local', path: rawPath }
            : { kind: 'remote', url: rawPath || url }
          const layer = await loadTileset(url, label, source)
          return {
            loaded: true,
            ...(layer.framing ? { framing: layer.framing } : {}),
            layer: { id: layer.id, name: layer.name, url: redactUrl(layer.url) },
            view: (await collectSceneStatus()).view,
            layers_count: layersRef.current.length,
          }
        }
        if (action === 'remove') {
          const layer = requireLayer()
          removeLayer(layer.id)
          return { removed: layer.name, layers: layersRef.current.map((item) => item.name) }
        }
        if (action === 'visible') {
          if (typeof args.visible !== 'boolean') throw new Error('Provide visible (true or false).')
          const layer = requireLayer()
          setLayerVisible(layer.id, args.visible)
          return { id: layer.id, name: layer.name, visible: layer.visible }
        }
        if (action === 'basemap') {
          const id = typeof args.imagery === 'string' && args.imagery !== '' ? args.imagery : null
          if (id === null) {
            const outcome = await applyImagery(null, false)
            if (!outcome.ok) throw new Error(outcome.error)
            updateSettings({ imagery: null })
            return { imagery: null }
          }
          const source = config.imagery.find((item) => item.id === id || item.name === id) ?? null
          if (!source) {
            throw new Error(
              t('agent.unknownImagery', {
                name: id,
                list: config.imagery.map((item) => `${item.id} (${item.name})`).join(', ') || '—',
              }),
            )
          }
          const outcome = await applyImagery(source.id, false)
          if (!outcome.ok) throw new Error(outcome.error)
          updateSettings({ imagery: source.id })
          return { imagery: { id: source.id, name: source.name } }
        }
        if (action === 'terrain') {
          const id = typeof args.terrain === 'string' && args.terrain !== '' ? args.terrain : null
          if (id === null) {
            const outcome = await applyTerrain(null, false)
            if (!outcome.ok) throw new Error(outcome.error)
            updateSettings({ terrain: null })
            return { terrain: null }
          }
          const source = config.terrain.find((item) => item.id === id || item.name === id) ?? null
          if (!source) {
            throw new Error(
              t('agent.unknownTerrain', {
                name: id,
                list: config.terrain.map((item) => `${item.id} (${item.name})`).join(', ') || '—',
              }),
            )
          }
          const outcome = await applyTerrain(source.id, false)
          if (!outcome.ok) throw new Error(outcome.error)
          updateSettings({ terrain: source.id })
          return { terrain: { id: source.id, name: source.name } }
        }
        if (action === 'fly') {
          if (typeof args.lon !== 'number' || typeof args.lat !== 'number') throw new Error(t('agent.missingCoords'))
          const height = clampNumber(args.height, 1500, 1, 40000000)
          const heading = clampNumber(args.heading, 0, -360, 360)
          const pitch = clampNumber(args.pitch, -45, -90, 90)
          const duration = motionDuration(clampNumber(args.duration, 1.2, 0, 5))
          const destination = Cesium.Cartesian3.fromDegrees(args.lon, args.lat, height)
          const orientation = {
            heading: Cesium.Math.toRadians(heading),
            pitch: Cesium.Math.toRadians(pitch),
            roll: 0,
          }
          const hidden =
            (typeof document !== 'undefined' && document.visibilityState === 'hidden') ||
            canvasCssSize(viewer) === null
          if (hidden || duration === 0) {
            // Synchronous setView avoids requestAnimationFrame throttling when
            // the panel is hidden or an instant move is requested.
            viewer.camera.setView({ destination, orientation })
            try { viewer.render?.() } catch {}
          } else {
            await new Promise((resolve) => {
              let settled = false
              const finish = () => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                resolve()
              }
              const timer = setTimeout(() => {
                // If rAF stalled mid-flight (e.g. tab hidden), snap cleanly to
                // the requested camera pose instead of returning a stale view.
                try { viewer.camera.setView({ destination, orientation }) } catch {}
                finish()
              }, Math.round(duration * 1000) + 800)
              viewer.camera.flyTo({
                destination,
                orientation,
                duration,
                complete: finish,
                cancel: finish,
              })
            })
            try { viewer.render?.() } catch {}
          }
          return { view: (await collectSceneStatus()).view }
        }
        if (action === 'reset') {
          resetView()
          await delay(1400)
          return { view: (await collectSceneStatus()).view }
        }
        if (action === 'extract') {
          // Agent tool earth_extract: orthophoto + tiled instance segmentation.
          // Runs for minutes, so it owns a visible progress overlay and a real
          // cancel button (audit P0-5); the result is drawn as one agent overlay.
          if (agentExtractActive) {
            throw new Error(`[busy] ${t('parse.err.busy')} next: 等当前提取结束，或在进度浮层上按「停止」后再试。`)
          }
          agentExtractActive = true
          try {
            return await runAgentExtractCommand({
              viewer,
              Cesium,
              meta: metaRef.current,
              args,
              sessionId: deps.getSession?.(),
              t,
              message,
              drawAgentOverlay,
              agentOverlayState: agentOverlayRef.current,
              extract: deps.runAgentExtraction,
            })
          } finally {
            agentExtractActive = false
          }
        }
        if (action === 'pick') {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            throw new Error(
              '[panel_hidden] Digital Earth window or tab is hidden in the background; depth buffer picking is unavailable. next: Bring the Digital Earth window or tab to the foreground and retry earth_scene action=pick.',
            )
          }
          const size = canvasCssSize(viewer, { requireLayout: true })
          if (!size) {
            throw new Error(
              '[panel_hidden] Digital Earth panel is not visible. next: Switch to the Digital Earth panel and retry earth_scene action=pick.',
            )
          }
          const normalized = ({ u, v }) => ({
            u: clampNumber(u, 0.5, 0, 1),
            v: clampNumber(v, 0.5, 0, 1),
          })
          const batch = Array.isArray(args.points) && args.points.length > 0
          const points = batch ? args.points.map(normalized) : [normalized(args)]
          const pick = () => pickViewportPoints({ viewer, Cesium, size, points, overlays: agentOverlayRef.current, pickResult })
          const results = args.capture_id
            ? pickFromCaptureView(viewer, session ?? deps.getSession?.(), args.capture_id, pick)
            : pick()
          const provenance = args.capture_id ? { capture_id: args.capture_id } : {}
          return batch
            ? { ...provenance, count: results.length, height_reference: results.every(row => row.height_reference === results[0].height_reference) ? results[0].height_reference : 'mixed', viewport_css: size, results }
            : { ...provenance, ...results[0] }
        }
        if (action === 'draw') {
          if (args.annotation_id) return deps.updateNote(args.annotation_id, args.note)
          // Agent clear is scoped: it only removes what earlier earth_draw calls
          // created. User-imported, hand-drawn and parsed overlays survive.
          if (args.clear === true) clearAgentOverlays('draw', { origin: 'agent' })
          const outcome = args.geojson !== undefined
            ? drawAgentOverlay(Cesium, viewer, args.geojson, args.style, args.label)
            : { drawn: 0, by_type: { points: 0, lines: 0, polygons: 0 }, bbox: null }
          const value = {
            ok: true,
            cleared: args.clear === true,
            drawn: outcome.drawn,
            by_type: outcome.by_type,
            bbox: outcome.bbox,
            overlays: agentOverlayRef.current.draw.length + agentOverlayRef.current.measure.length,
          }
          if (typeof args.label === 'string' && args.label !== '') value.label = args.label
          return value
        }
        if (action === 'measure') {
          // Same scoping as draw: only earlier Agent measurements are removed,
          // never the user's own measuring results or annotations.
          if (args.clear === true) clearAgentOverlays('measure', { origin: 'agent' })
          const value = measureAgentOverlay(Cesium, viewer, args)
          value.cleared = args.clear === true
          value.overlays = agentOverlayRef.current.draw.length + agentOverlayRef.current.measure.length
          return value
        }
        if (action === 'report') {
          const meta = metaRef.current
          if (!meta?.reportUrl) throw new Error(t('agent.notReady'))
          const report = await buildSceneReport(args)
          const response = await fetch(meta.reportUrl, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(report),
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const saved = await response.json()
          return {
            operation: 'report',
            path: saved.path,
            format: saved.format ?? report.format,
            bytes: saved.bytes,
            title: report.title,
            sections: report.sections,
            failed: report.failed,
            ...(args.preview === true && report.format === 'html' ? { html: report.content } : {}),
          }
        }
        // v1.8 Stage 1: the Host extension service asks for the committed
        // selection so a sibling plugin can act on it without touching the
        // Cesium viewer. Only a normalized, JSON-safe copy leaves the panel.
        if (action === 'select_layer') return selectSceneLayer(agentOverlayRef.current, args)
        if (action === 'get_selection') {
          const sel = typeof getSelection === 'function' ? getSelection() : null
          const result = normalizeSelection(sel)
          if (deps.getPointEvidence) result.point_evidence = deps.getPointEvidence() ?? null
          return result
        }
        throw new Error(t('agent.badAction', { action: String(action) }))
      }

  return { runCommand }
}

// ---------------------------------------------------------------------------
// Agent extraction command (`earth_extract`)
//
// Audit 2026-12-06 P0-5: one run can take minutes, and the old code waited on a
// single blind 230 s abort while the panel showed nothing, so a wedged run looked
// exactly like a frozen app and was impossible to stop. Now every segmentation
// window feeds a visible overlay (coalesced to <=8 repaints/s by
// ui/task-progress.js), the stop button aborts the same AbortSignal the pipeline
// watches, and the deadline is staged: a long silence is stopped early, the total
// ceiling stays below the caller's 240 s command watchdog so the user always gets
// the actionable timeout message instead of a bare abandon.
// ---------------------------------------------------------------------------

const AGENT_EXTRACT_IDLE_MS = 90000
const AGENT_EXTRACT_CEILING_MS = 200000

async function runAgentExtractCommand(options) {
  const { viewer, Cesium, meta, args, sessionId, t, message, drawAgentOverlay, agentOverlayState } = options
  const extract = typeof options.extract === 'function' ? options.extract : runAgentExtraction
  const abort = new AbortController()
  let cancelledByUser = false
  let stalled = false
  let expired = false
  const progress = mountTaskProgress({
    t,
    titleKey: 'tool.action.extract',
    onCancel: () => {
      if (cancelledByUser) return
      cancelledByUser = true
      abort.abort()
    },
  })
  const idle = () => {
    stalled = true
    abort.abort()
  }
  let idleTimer = setTimeout(idle, AGENT_EXTRACT_IDLE_MS)
  const ceilingTimer = setTimeout(() => { expired = true; abort.abort() }, AGENT_EXTRACT_CEILING_MS)
  const touch = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(idle, AGENT_EXTRACT_IDLE_MS)
  }
  const onProgress = (event) => {
    touch()
    const patch = progressPatch(event)
    if (progress && Object.keys(patch).length > 0) progress.update(patch)
  }
  try {
    const result = await extract({
      viewer,
      Cesium,
      meta,
      bbox: args.bbox ?? null,
      classes: args.classes ?? null,
      sessionId,
      separateClasses: args.separate_classes === true,
      reuse: args.reuse !== false,
      namedLabels: args.named_labels === true,
      multiScale: args.multi_scale === true,
      maxFeatures: args.max_features,
      maxCalls: args.max_calls,
      label: typeof args.label === 'string' ? args.label : undefined,
      clear: args.clear === true,
      clearAgent: () => clearExtractionOverlay({ state: agentOverlayState, viewer }),
      signal: abort.signal,
      onProgress,
      draw: drawAgentOverlay,
    })
    if (cancelledByUser) return { ...result, cancelled: true, stopped: true, message: t('parse.cancelled') }
    if (stalled) {
      throw Object.assign(
        new Error(`[timeout] ${t('parse.err.timeout')} next: 面板可能被切到后台或视觉模型长时间无响应；重试，或先缩小画面范围。`),
        { code: 'timeout' },
      )
    }
    if (expired) {
      throw Object.assign(
        new Error(`[timeout] ${t('agent.commandTimeout', { seconds: Math.round(AGENT_EXTRACT_CEILING_MS / 1000) })}`),
        { code: 'timeout' },
      )
    }
    progress?.finish({ found: result?.count })
    return result
  } catch (error) {
    if (cancelledByUser) return { cancelled: true, stopped: true, count: 0, message: t('parse.cancelled') }
    if (error?.code === 'timeout') throw error
    if (error?.code === 'restricted_source') {
      throw Object.assign(new Error('[restricted_source] ' + t('selection.restricted')), { code: error.code })
    }
    const text = message(error)
    throw new Error(text.includes('next:') ? text : `${text} next: 检查面板是否已打开、视觉模型是否可用，或缩小范围后重试。`)
  } finally {
    clearTimeout(idleTimer)
    clearTimeout(ceilingTimer)
    progress?.dispose()
  }
}

// ---------------------------------------------------------------------------
// Selection normalization (v1.8 Stage 1 `get_selection`)
//
// `peekSelection` hands over the live object: a committed ground ring, a point
// pick, or a screen-space marquee. The Agent contract is a small JSON document
// with WGS84 coordinates only, so this pure mapper keeps the shapes it knows
// and never copies the Cesium `positions` array.
// ---------------------------------------------------------------------------

/** Selections confined to the screen: no ground geometry to report. */
const NO_GEOMETRY_SELECTION_KINDS = new Set(['screen', 'objects'])
/** Ring kinds that become a WGS84 polygon (`rectangle` is the real marquee kind). */
const POLYGON_SELECTION_KINDS = new Set(['rectangle', 'box', 'lasso', 'vision', 'area'])

/** Null-selection answer; every field of the contract is present. */
function noSelectionResult(reason) {
  return { ok: true, selection: null, reason }
}

/** `capturedAt` in milliseconds: numbers pass through, ISO strings are parsed. */
function selectionCapturedAt(value) {
  if (Number.isFinite(value)) return Math.round(value)
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return Date.now()
}

/** Copy a ring to `[lon, lat]` pairs (dropping altitude); null when malformed. */
function copySelectionRing(source) {
  if (!Array.isArray(source)) return null
  const ring = []
  for (const point of source) {
    if (!Array.isArray(point)) return null
    ring.push([point[0], point[1]])
  }
  return ring
}

/** Append the first vertex when the ring is not closed yet. */
function closeSelectionRing(ring) {
  const first = ring[0]
  const last = ring[ring.length - 1]
  if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push([first[0], first[1]])
  return ring
}

/** A GeoJSON ring needs three vertices plus closure and finite lon/lat everywhere. */
function isUsableSelectionRing(ring) {
  return ring.length >= 4 && ring.every(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))
}

/** Point pick: `lon`/`lat` (with a `point` fallback) plus an optional height. */
function normalizePointSelection(sel, capturedAt) {
  const lon = Number.isFinite(sel.lon) ? sel.lon : sel.point?.[0]
  const lat = Number.isFinite(sel.lat) ? sel.lat : sel.point?.[1]
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return noSelectionResult('invalid_selection')
  const fallbackHeight = sel.point?.[2]
  const height = Number.isFinite(sel.height) ? sel.height : Number.isFinite(fallbackHeight) ? fallbackHeight : null
  return {
    ok: true,
    selection: { mode: 'point', polygon_wgs84: null, pick_lonlat: [lon, lat, height], capturedAt },
  }
}

/**
 * Ground ring: `ring` (committed selections) or `polygon.coordinates[0]` (AOI
 * helpers). `rectangle` and `box` both leave as `mode: 'box'` so callers have a
 * single name for a rectangular area.
 */
function normalizePolygonSelection(sel, capturedAt) {
  const source = Array.isArray(sel.ring) ? sel.ring : sel.polygon?.coordinates?.[0]
  const copied = copySelectionRing(source)
  const ring = copied ? closeSelectionRing(copied) : null
  if (!ring || !isUsableSelectionRing(ring)) return noSelectionResult('invalid_selection')
  const mode = sel.kind === 'rectangle' || sel.kind === 'box' ? 'box' : sel.kind
  return {
    ok: true,
    selection: {
      mode,
      polygon_wgs84: { type: 'Polygon', coordinates: [ring] },
      pick_lonlat: null,
      capturedAt,
    },
  }
}

/** Map a committed selection onto the `{ ok, selection, reason }` Agent contract. */
function normalizeSelection(sel) {
  if (sel === null || typeof sel !== 'object' || Array.isArray(sel)) return noSelectionResult('no_ground_geometry')
  if (NO_GEOMETRY_SELECTION_KINDS.has(sel.kind)) return noSelectionResult('no_ground_geometry')
  const capturedAt = selectionCapturedAt(sel.created_at)
  if (sel.kind === 'point') return normalizePointSelection(sel, capturedAt)
  if (POLYGON_SELECTION_KINDS.has(sel.kind)) return normalizePolygonSelection(sel, capturedAt)
  return noSelectionResult('invalid_selection')
}
