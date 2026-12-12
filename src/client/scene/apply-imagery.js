import { registerImage } from './image-sources.js'
import { imageryProvider } from '../api.js'
import { tiandituLabelSource } from '../../shared/map-sources.js'
import { resolveFrameSource, resolveSourceFrames } from './raster-time.js'
import { applyTone } from './imagery-tone.js'
import { rememberRasterUsage } from './raster-usage.js'
import { message } from '../format.js'

export function createImagerySwitch({ cesiumRef, viewerRef, sourcesRef, rasterFramesRef, imageryRef, getTone, net, setImageryBusy, showToast, t, imagerySeqRef, imageryErrorUnsubRef, labelRef, setMapIssue }) {
  return async function applyImagery(id, notify, frameIndex) {
    const Cesium = cesiumRef.current
    const viewer = viewerRef.current
    if (!Cesium || !viewer) return { ok: false, error: t('agent.notReady') }
    const config = sourcesRef.current
    const rawSource = config?.imagery.find((item) => item.id === id) ?? null
    const activeFrame = frameIndex !== undefined ? frameIndex : (rasterFramesRef.current[id] ?? 0)
    const source = rawSource ? resolveFrameSource(rawSource, activeFrame) : null
    const seq = (imagerySeqRef.current += 1)
    setImageryBusy(true)
    try {
      let provider, label, failure, labelFailure
      try {
        provider = source ? await net.withNetworkTimeout(imageryProvider(Cesium, source)) : null
        const labels = tiandituLabelSource(source, config.settings.tiandituLabels !== false)
        if (labels) {
          try { label = await net.withNetworkTimeout(imageryProvider(Cesium, labels)) }
          catch (error) { labelFailure = error }
        }
      } catch (error) {
        failure = error
        provider = await imageryProvider(Cesium, { type: 'offline' })
      }
      if (viewer !== viewerRef.current || viewer.isDestroyed?.() || seq !== imagerySeqRef.current) return { ok: false, stale: true }
      try {
        imageryErrorUnsubRef.current?.()
      } catch {
        /* previous provider may already be disposed */
      }
      imageryErrorUnsubRef.current = null
      if (labelRef.current) viewer.scene.imageryLayers.remove(labelRef.current, true)
      labelRef.current = null
      if (imageryRef.current) {
        viewer.scene.imageryLayers.remove(imageryRef.current, true)
        imageryRef.current = null
      }
      if (source && provider) {
        // Index 0: the basemap is always the BOTTOM imagery layer, so switching
        // it never covers the L3 raster overlays stacked above it.
        imageryRef.current = viewer.scene.imageryLayers.addImageryProvider(provider, 0)
        rememberRasterUsage(imageryRef.current, source.usage)
        if (!failure) registerImage(imageryRef.current, source, 'base', resolveSourceFrames(rawSource)[activeFrame])
        applyTone(imageryRef.current, getTone())
        if (label) labelRef.current = viewer.scene.imageryLayers.addImageryProvider(label, 1)
        let firstFailureAt = 0
        let tileFailures = 0
        let tileWarned = false
        const removeError = typeof provider.errorEvent?.addEventListener === 'function'
          ? provider.errorEvent.addEventListener(event => {
              if (seq !== imagerySeqRef.current || event?.error?.name === 'AbortError' || event?.error?.statusCode === 404) return
              const now = Date.now()
              if (now - firstFailureAt > 5000) { firstFailureAt = now; tileFailures = 0 }
              tileFailures += 1
              const status = event?.error?.statusCode
              if (!tileWarned && ([401,403,429].includes(status) || tileFailures >= 3)) {
                tileWarned = true
                const warning = t('toast.basemapTilesWarn', { name: source.name })
                showToast(warning)
                if (!failure && source.type !== 'offline') {
                  void imageryProvider(Cesium, { type: 'offline' }).then(background => {
                    if (seq !== imagerySeqRef.current || viewerRef.current !== viewer || viewer.isDestroyed?.()) return
                    const layers = viewer.scene.imageryLayers
                    imageryErrorUnsubRef.current?.()
                    imageryErrorUnsubRef.current = null
                    if (labelRef.current) layers.remove(labelRef.current, true)
                    labelRef.current = null
                    if (imageryRef.current) layers.remove(imageryRef.current, true)
                    imageryRef.current = layers.addImageryProvider(background, 0)
                    setMapIssue({ id, provider: source.connectionId, detail: status ? 'HTTP ' + status : warning })
                    viewer.scene.requestRender?.()
                  }).catch(() => {})
                }
              }
            })
          : null
        let labelWarned = false
        const removeLabelError = label?.errorEvent?.addEventListener(() => {
          if (labelWarned || seq !== imagerySeqRef.current) return
          labelWarned = true
          showToast(t('map.labelsFailed'))
        })
        imageryErrorUnsubRef.current = () => { removeError?.(); removeLabelError?.() }
        if (labelFailure) showToast(t('map.labelsFailed'))
        if (notify && !failure) showToast(t('toast.basemap', { name: source.name }))
      } else if (notify) {
        showToast(t('toast.basemapNone'))
      }
      viewer.scene.requestRender?.()
      setMapIssue(failure ? { id, provider: source?.connectionId, detail: message(failure) } : null)
      if (failure) {
        showToast(t('toast.basemapFailed', { message: message(failure) }))
        return { ok: false, error: message(failure) }
      }
      return { ok: true, source }
    } catch (error) {
      if (seq !== imagerySeqRef.current) return { ok: false, stale: true }
      showToast(t('toast.basemapFailed', { message: message(error) }))
      return { ok: false, error: message(error) }
    } finally {
      if (seq === imagerySeqRef.current) setImageryBusy(false)
    }
  }
}
