import { requireRasterOutput } from './raster-usage.js'
import { paintFrameCredits } from './capture-credits.js'
/**
 * scene/capture.js — scene snapshots (canvas → data URL) for screenshots and the
 * Agent capture bridge.
 *
 * Capture contract (v1.6.2, audit D6 option A): the bitmap is produced from the
 * Cesium canvas alone. DOM chrome never reaches the picture, so the service does
 * not toggle a "capturing" class, hide overlays, or wait painted frames first.
 * The only DOM drawing is the optional HUD/vector-label overlay painted onto the
 * 2D copy, controlled by include_hud.
 *
 * Extracted from ViewerSurface in v1.6 Phase 2. The chrome (toolbars / HUD) is
 * hidden before grabbing the frame, the buffer is always rendered at full
 * resolution (the balanced tier trades sharpness for motion; a capture wants the
 * picture), and the data URL is bounded (7.5 MB) with JPEG quality steps before
 * failing clearly.
 *
 * Dependencies are injected so this module holds no React state: viewer/root refs
 * arrive as getters, and chrome/HUD helpers plus the frame scheduler are passed in.
 *
 * v1.5.2 P0 4.1: an Agent capture also reports the camera pose and scene context
 * it was taken from (lon/lat/height/heading/pitch, view centre, layers, imagery,
 * terrain, plugin version) so the Host can store a provenance sidecar next to the
 * image. Every number is read from Cesium and null when unavailable — never
 * guessed.
 */
import { rememberCaptureView } from './capture-view.js'
import { isBlankCanvasFrame, viewportGeoMetadata } from './screen-coords.js'

const RAD_TO_DEG = 180 / Math.PI
const roundCoordinate = (value) => Math.round(value * 1e7) / 1e7
const roundElevation = (value) => Math.round(value * 1e2) / 1e2

/** A finite number, or null: capture metadata must never invent a value. */
const finiteNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** Camera pose at capture time (degrees, metres), or null before the viewer is ready. */
function cameraMetadata(viewer) {
  const camera = viewer?.camera
  const carto = camera?.positionCartographic
  if (!carto) return null
  const lon = finiteNumber(carto.longitude)
  const lat = finiteNumber(carto.latitude)
  const height = finiteNumber(carto.height)
  if (lon === null || lat === null || height === null) return null
  const heading = finiteNumber(camera.heading)
  const pitch = finiteNumber(camera.pitch)
  return {
    lon: roundCoordinate(lon * RAD_TO_DEG),
    lat: roundCoordinate(lat * RAD_TO_DEG),
    height: roundElevation(height),
    heading: heading === null ? null : Math.round(heading * RAD_TO_DEG * 10) / 10,
    pitch: pitch === null ? null : Math.round(pitch * RAD_TO_DEG * 10) / 10,
  }
}

/**
 * Scene provenance for one capture. Shape is fixed and additive-only; the Host
 * re-validates every field before it reaches disk or a tool result.
 */
function captureMetadata({ viewer, Cesium, meta, config, layers, geo = null, outputWidth = null, outputHeight = null }) {
  const imageryId = config?.settings?.imagery
  const terrainId = config?.settings?.terrain
  const imagery = Array.isArray(config?.imagery) ? config.imagery.find((item) => item?.id === imageryId) : null
  const terrain = Array.isArray(config?.terrain) ? config.terrain.find((item) => item?.id === terrainId) : null
  const resolvedGeo = geo ?? viewportGeoMetadata(viewer, Cesium, outputWidth, outputHeight)
  return {
    captured_at: new Date().toISOString(),
    camera: cameraMetadata(viewer),
    center: resolvedGeo.center,
    corners_wgs84: resolvedGeo.corners_wgs84,
    view_rectangle: resolvedGeo.view_rectangle,
    ground_resolution_m_per_px: resolvedGeo.ground_resolution_m_per_px,
    height_reference: 'ellipsoid',
    layers: (Array.isArray(layers) ? layers : [])
      .filter((layer) => typeof layer?.name === 'string' && layer.name !== '')
      .slice(0, 200)
      .map((layer) => ({ name: layer.name, visible: layer.visible === true, kind: typeof layer.kind === 'string' ? layer.kind : null })),
    imagery: typeof imagery?.name === 'string' ? imagery.name : null,
    terrain: typeof terrain?.name === 'string' ? terrain.name : null,
    plugin_version: typeof meta?.version === 'string' ? meta.version : null,
  }
}

export function createCaptureService({ getViewer, getRoot, getSettings, getMeta, getSession, getCesium, getLayers, t, showToast, revealPanel, drawCaptureOverlay, drawVectorLabels }) {
  const MAX_CAPTURE_DATAURL = 7_500_000

  /** The panel is "hidden" when its tab is not laid out or the whole window is hidden. */
  const panelIsHidden = () => {
    const root = getRoot()
    return (
      !root ||
      root.offsetWidth < 32 ||
      root.offsetHeight < 32 ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    )
  }

  /** Render the canvas at the requested width and return a data URL. */
  async function renderSnapshot(options = {}, captureSession = null) {
    const viewer = getViewer()
    if (!viewer) throw new Error(t('agent.noViewer'))
    let hidden = panelIsHidden()
    // Try to bring a hidden panel forward first; if it stays hidden (e.g. off-screen
    // or background tab), render is still attempted and guarded by canvas size +
    // blank-frame detection below so black/empty buffers fail clearly.
    if (hidden && typeof revealPanel === 'function') {
      try {
        revealPanel()
      } catch {
        // Revealing is best-effort; the off-screen path below still runs.
      }
      for (let attempt = 0; attempt < 6 && panelIsHidden(); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
    }
    const width = Math.round(Math.min(Math.max(Number(options.width) || 1280, 480), 2560))
    const format = options.format === 'png' ? 'png' : 'jpeg'
    const settings = getSettings()?.settings ?? {}
    const includeHud = typeof options.include_hud === 'boolean' ? options.include_hud : settings.screenshotHud === true
    // Captures always use the full-quality buffer: the balanced tier trades
    // sharpness for motion, and the user asked for a picture, not a frame budget.
    // The tier's scale is restored afterwards.
    const previousResolutionScale = viewer.resolutionScale
    viewer.resolutionScale = 1
    try {
      viewer.resize()
      viewer.render()
      const canvas = viewer.canvas
      const sourceWidth = canvas?.width ?? 0
      const sourceHeight = canvas?.height ?? 0
      if (sourceWidth < 32 || sourceHeight < 32) {
        throw new Error(`${t('agent.hiddenPanel')} [panel_hidden] next: Bring the Digital Earth panel to the foreground and retry earth_capture.`)
      }
      let scale = 1
      let quality = 0.9
      let targetWidth = 0
      let targetHeight = 0
      let dataUrl = ''
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const drawWidth = Math.max(320, Math.round(width * scale))
        targetWidth = Math.min(drawWidth, sourceWidth)
        targetHeight = Math.max(1, Math.round((targetWidth * sourceHeight) / sourceWidth))
        const target = document.createElement('canvas')
        target.width = targetWidth
        target.height = targetHeight
        const context = target.getContext('2d')
        requireRasterOutput(viewer, 'capture')
        if (options.forAgent) requireRasterOutput(viewer, 'analysis')
        if (options.report) requireRasterOutput(viewer, 'report')
        context.drawImage(canvas, 0, 0, targetWidth, targetHeight)
        if (attempt === 0 && isBlankCanvasFrame(context, targetWidth, targetHeight)) {
          throw new Error(
            '[blank_capture] Captured frame is completely black (WebGL was throttled or not painted while hidden). next: Bring the Digital Earth window and panel to the foreground, wait a moment, and retry earth_capture.',
          )
        }
        drawVectorLabels?.(context, targetWidth, targetHeight)
        if (typeof options.drawOverlay === 'function') options.drawOverlay(context, targetWidth, targetHeight)
        if (includeHud) drawCaptureOverlay(context, targetWidth, targetHeight)
        paintFrameCredits(viewer, context, targetWidth, targetHeight)
        dataUrl = format === 'png' ? target.toDataURL('image/png') : target.toDataURL('image/jpeg', quality)
        if (dataUrl.length <= MAX_CAPTURE_DATAURL) break
        if (format === 'jpeg') quality = Math.max(0.5, quality - 0.15)
        else scale *= 0.75
      }
      if (dataUrl.length > MAX_CAPTURE_DATAURL) throw new Error(t('agent.captureTooLarge'))
      // Sample viewport geometry on the exact rendered frame before restoring
      // resolutionScale so depth-buffer picks match the exported image 1:1.
      const Cesium = typeof getCesium === 'function' ? getCesium() : null
      const geo = viewportGeoMetadata(viewer, Cesium, targetWidth, targetHeight)
      const captureId = captureSession ? rememberCaptureView(viewer, captureSession) : null
      return { dataUrl, width: targetWidth, height: targetHeight, includeHud, format, geo, captureId }
    } finally {
      viewer.resolutionScale = previousResolutionScale
      viewer.resize()
    }
  }

  async function screenshot() {
    try {
      const shot = await renderSnapshot({ format: 'png' })
      const link = document.createElement('a')
      link.href = shot.dataUrl
      link.download = `digital-earth-${new Date().toISOString().replace(/[:.]/g, '-')}.png`
      link.click()
      showToast(t('toast.screenshotSaved'))
    } catch (error) {
      showToast(t('toast.screenshotFailed', { message: error?.message ?? String(error) }), { retry: screenshot })
    }
  }

  /** Snapshot the scene and hand the file to the Host for the Agent to read. */
  async function captureScene(options = {}, session = null) {
    const meta = getMeta()
    if (!meta?.captureUrl) throw new Error(t('agent.notReady'))
    const captureSession = session ?? getSession() ?? ''
    const shot = await renderSnapshot({ ...options, forAgent: true }, captureSession)
    const metadata = captureMetadata({
      viewer: getViewer(),
      Cesium: typeof getCesium === 'function' ? getCesium() : null,
      meta,
      config: typeof getSettings === 'function' ? getSettings() : null,
      layers: typeof getLayers === 'function' ? getLayers() : [],
      geo: shot.geo,
      outputWidth: shot.width,
      outputHeight: shot.height,
    })
    if (shot.captureId) metadata.capture_id = shot.captureId
    const response = await fetch(`${meta.captureUrl}?token=${encodeURIComponent(meta.token)}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        session: captureSession,
        dataUrl: shot.dataUrl,
        width: shot.width,
        height: shot.height,
        hud: shot.includeHud,
        label: typeof options.label === 'string' ? options.label : '',
        metadata,
      }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const saved = await response.json()
    // The Host echoes the validated metadata back, so the caller reports exactly
    // what the sidecar holds; an older Host has no echo and the page's copy stays.
    const echoed = saved !== null && typeof saved === 'object' && saved.metadata !== null && typeof saved.metadata === 'object' && !Array.isArray(saved.metadata) ? saved.metadata : null
    showToast(t('toast.captureSaved'), { detail: saved?.path || saved?.name })
    return {
      ...saved,
      hud: shot.includeHud,
      metadata: echoed ?? metadata,
      metadata_path: typeof saved.metadata_path === 'string' ? saved.metadata_path : null,
    }
  }

  return { renderSnapshot, screenshot, captureScene }
}
