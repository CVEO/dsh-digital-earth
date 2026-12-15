import { registerImage } from './image-sources.js'
import { localXyzPath } from '../../shared/local-xyz.js'
import { checkRasterCoverage, makeCoverageBackdrop, waitForRasterFrame } from './raster-coverage.js'
import { rememberRasterUsage } from './raster-usage.js'

const splits = new WeakMap()
export const hasRasterSplit = viewer => splits.has(viewer)

function viewport({ camera, canvas, scene }, C) {
  const ellipsoid = scene.globe.ellipsoid
  const rect = camera.computeViewRectangle(ellipsoid)
  if (!rect || !canvas.clientWidth) return null
  const point = camera.pickEllipsoid(new C.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2), ellipsoid)
  if (!point) return null
  const center = ellipsoid.cartesianToCartographic(point)
  const width = C.Rectangle.computeWidth(rect)
  const zoom = Math.round(Math.log2(2 * Math.PI * canvas.clientWidth / (width * 256)))
  return {
    lon: C.Math.toDegrees(center.longitude), lat: C.Math.toDegrees(center.latitude),
    bounds: [rect.west, rect.south, rect.east, rect.north].map(x => C.Math.toDegrees(x)),
    zoom: Math.max(0, Math.min(23, zoom)),
  }
}

// Each owner gets a private namespace. No live Cesium objects cross the bridge.
export function createRasterSession(record, makeProvider) {
  const { viewer, Cesium } = record?.rasterContext?.() ?? {}
  if (!viewer?.scene || !Cesium || viewer.isDestroyed?.()) return null
  const layers = viewer.imageryLayers
  const slots = new Map()
  const backdrops = new Map()
  const pending = new Map()
  const listeners = new Set()
  let closed = false
  let split = null
  const alive = () => !closed && !viewer.isDestroyed?.()
  const render = () => viewer.scene.requestRender()
  const getViewport = () => alive() ? viewport(viewer, Cesium) : null

  function setSide(id, side) {
    slots.get(id).splitDirection = side
    if (backdrops.has(id)) backdrops.get(id).splitDirection = side
  }

  function stopCompare() {
    if (!split) return
    if (alive()) {
      for (const id of split.ids) setSide(id, Cesium.SplitDirection.NONE)
      viewer.scene.splitPosition = split.previous
      render()
    }
    splits.delete(viewer)
    split = null
  }

  function compare(left, right = null, ratio = 0.5) {
    if (!alive() || !slots.has(left) || (right !== null && (!slots.has(right) || left === right)) ||
        !Number.isFinite(ratio)) throw new Error('invalid_comparison')
    if (!split && (splits.has(viewer) || record.rasterContext().comparing)) throw new Error('comparison_in_use')
    const position = Math.min(1, Math.max(0, ratio))
    if (split?.ids[0] === left && (split.ids[1] ?? null) === right) {
      if (viewer.scene.splitPosition !== position) {
        viewer.scene.splitPosition = position
        render()
      }
      return
    }
    stopCompare()
    splits.set(viewer, true)
    split = { ids: right === null ? [left] : [left, right], previous: viewer.scene.splitPosition }
    setSide(left, Cesium.SplitDirection.LEFT)
    if (right !== null) setSide(right, Cesium.SplitDirection.RIGHT)
    viewer.scene.splitPosition = position
    render()
  }

  async function change(entries, { coverage = false, signal } = {}, ratio = null) {
    if (!alive()) throw Error('surface_closed')
    for (const { id, source, alpha } of entries) {
      const local = source?.type === 'xyz' && localXyzPath(source.url)
      // An extension may serve its own same-origin tiles in Web and Desktop.
      const localTiles = source?.type === 'wmts' && !source.connectionId &&
        /^\/api\/[a-z0-9-]+\/tiles\?[a-zA-Z0-9_={}&.-]+$/.test(source.url)
      if (!id || typeof id !== 'string' || !Number.isFinite(alpha) ||
          !['xyz', 'wmts', 'wms', 'arcgis', 'single'].includes(source?.type) ||
          (source.type === 'single' && (!Array.isArray(source.bounds) || source.bounds.length !== 4 ||
            !source.bounds.every(Number.isFinite))) ||
          (!local && !localTiles && !/^https?:\/\//i.test(source.url))) throw Error('invalid_raster')
    }
    const ticket = new AbortController()
    for (const { id } of entries) {
      pending.get(id)?.abort()
      pending.set(id, ticket)
    }
    const deadline = setTimeout(() => ticket.abort(Error('raster_timeout')), 25000)
    const active = signal ? AbortSignal.any([signal, ticket.signal]) : ticket.signal
    const current = () => alive() && entries.every(({ id }) => pending.get(id) === ticket)
    const staged = []
    let committed = false
    let onAbort, offCamera
    try {
      active.throwIfAborted()
      const cancelled = new Promise((_, reject) => {
        onAbort = () => reject(active.reason)
        active.addEventListener('abort', onAbort, { once: true })
      })
      const view = coverage ? getViewport() : null
      const checkView = () => {
        const now = getViewport()
        if (!now || !view || now.zoom !== view.zoom ||
            Math.abs(now.lon - view.lon) > 1e-7 || Math.abs(now.lat - view.lat) > 1e-7) {
          ticket.abort(Error('raster_view_changed'))
        }
      }
      if (coverage) offCamera = viewer.camera.moveEnd.addEventListener(checkView)
      const prepared = await Promise.race([cancelled, Promise.all(entries.map(async ({ source }) => {
        const provider = await makeProvider(Cesium, source)
        active.throwIfAborted()
        if (coverage) await checkRasterCoverage(provider, view, Cesium, active)
        return provider
      }))])
      active.throwIfAborted()
      entries.forEach(({ id, source, alpha }, index) => {
        const old = slots.get(id)
        const layer = layers.addImageryProvider(prepared[index], old ? layers.indexOf(old) : undefined)
        const next = { id, old, layer, source, alpha: Math.max(0, Math.min(1, alpha)) }
        staged.push(next)
        // A shown layer with zero opacity still loads and uploads its textures.
        layer.alpha = coverage ? 0 : next.alpha
        layer.splitDirection = old?.splitDirection ?? Cesium.SplitDirection.NONE
        rememberRasterUsage(layer, source.usage)
        if (coverage && !backdrops.has(id)) {
          next.backdrop = layers.addImageryProvider(makeCoverageBackdrop(Cesium), layers.indexOf(layer))
          next.backdrop.alpha = 0
          next.backdrop.splitDirection = layer.splitDirection
        }
      })
      if (coverage) {
        await waitForRasterFrame(viewer, Cesium, staged, active)
        checkView()
      }
      active.throwIfAborted()
      if (ratio !== null && !split && (splits.has(viewer) || record.rasterContext().comparing)) throw Error('comparison_in_use')
      for (const { id, old, layer, backdrop, alpha, source } of staged) {
        registerImage(layer, source, 'history')
        layer.alpha = alpha
        if (old) layers.remove(old)
        if (backdrop) {
          backdrop.alpha = 1
          backdrops.set(id, backdrop)
        }
        if (!coverage && backdrops.has(id)) {
          layers.remove(backdrops.get(id))
          backdrops.delete(id)
        }
        slots.set(id, layer)
      }
      committed = true
      if (ratio !== null) compare(entries[0].id, entries[1].id, ratio)
      render()
      return true
    } catch (error) {
      if (!current()) return false
      throw error
    } finally {
      if (!committed && !viewer.isDestroyed?.()) {
        for (const { layer, backdrop } of staged) {
          if (backdrop) layers.remove(backdrop)
          layers.remove(layer)
        }
        if (staged.length) render()
      }
      clearTimeout(deadline)
      offCamera?.()
      active.removeEventListener('abort', onAbort)
      for (const { id } of entries) if (pending.get(id) === ticket) pending.delete(id)
    }
  }

  const set = (id, source, alpha = 1, options) => change([{ id, source, alpha }], options)
  function setPair(left, leftSource, right, rightSource, ratio = 0.5, options) {
    if (left === right || !Number.isFinite(ratio)) throw Error('invalid_comparison')
    return change([{ id: left, source: leftSource, alpha: 1 }, { id: right, source: rightSource, alpha: 1 }], options, ratio)
  }

  function remove(id) {
    pending.get(id)?.abort()
    pending.delete(id)
    if (split?.ids.includes(id)) stopCompare()
    if (alive() && slots.has(id)) {
      layers.remove(slots.get(id))
      if (backdrops.has(id)) layers.remove(backdrops.get(id))
      render()
    }
    backdrops.delete(id)
    slots.delete(id)
  }

  function onViewSettled(callback) {
    if (!alive()) return () => {}
    const off = viewer.camera.moveEnd.addEventListener(() => callback(getViewport()))
    listeners.add(off)
    return () => { if (listeners.delete(off)) off() }
  }

  function dispose() {
    if (closed) return
    for (const off of listeners) off()
    listeners.clear()
    for (const id of slots.keys()) remove(id)
    for (const ticket of pending.values()) ticket.abort()
    pending.clear()
    closed = true
    record.rasters.delete(api)
  }
  const api = Object.freeze({ getViewport, onViewSettled, set, setPair, remove, compare, stopCompare, dispose })
  record.rasters ??= new Set()
  record.rasters.add(api)
  return api
}
